// dsh-minimax-media — MiniMax 生图 / 生视频插件（Host 半边）
//
// 能力：
//   · 三个 Agent 工具：minimax_image_generate / minimax_video_generate /
//     minimax_prompt_optimize，外加 minimax_config 读写 API Key。
//   · 一组同源 HTTP 路由，给 Web 面板（client.js）用：Key 只在 Host 侧，
//     浏览器永远拿不到明文 Key；生成结果落到本地目录后再由路由回放。
//   · 对接官方接口：POST /v1/images/generations（MiniMax-H3-Image）与
//     POST /v2/video_generation + GET /v2/query/video_generation/{task_id}
//     （MiniMax-H3）。
//
// 提示词优化：把用户的一句话想法按包内 docs/PROMPT_RULES.md 的规范改写成结构化提示词。
// 优先走 Host 的 llm 服务（用当前默认模型），不可用时退化为本地结构化的
// 编译式提示词，保证永远有可用结果。

import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'

export const name = 'minimax-media'
export const inject = ['tools']

const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url))
const BUILTIN_RULES_PATH = path.join(PACKAGE_ROOT, 'docs', 'PROMPT_RULES.md')

export const Config = Schema.object({
  apiKey: Schema.string().default(''),
  region: Schema.union([Schema.const('cn'), Schema.const('global')]).default('cn'),
  imageModel: Schema.string().default('MiniMax-H3-Image'),
  videoModel: Schema.string().default('MiniMax-H3'),
  outputDir: Schema.string().default(''),
  rulesPath: Schema.string().default(''),
  optimizeProvider: Schema.string().default(''),
  optimizeModel: Schema.string().default(''),
  requestTimeoutMs: Schema.number().default(600000),
  videoTimeoutMs: Schema.number().default(900000),
  pollIntervalMs: Schema.number().default(5000),
})

const BASE_URLS = {
  cn: 'https://api.minimax.cn',
  global: 'https://api.minimax.io',
}

const ROUTE_PREFIX = '/minimax-media'
const API_PREFIX = `${ROUTE_PREFIX}/api`

const IMAGE_RATIOS = ['auto', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9']
const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
const AREAS = ['1K', '2K', '4K']

// 参考图（图片编辑接口 /v1/images/edits）的限制，见官方文档：
// 1~16 张，JPG/PNG/WEBP/HEIC/HEIF，单文件 ≤ 64 MiB，请求体总量 ≤ 64 MiB。
const REFERENCE_LIMIT = 16
const REFERENCE_FILE_MAX_BYTES = 64 * 1024 * 1024
const REFERENCE_REQUEST_MAX_BYTES = 64 * 1024 * 1024
const REFERENCE_FORMATS = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.heic', 'image/heic'],
  ['.heif', 'image/heif'],
])
const REFERENCE_EXTENSIONS = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/heic', '.heic'],
  ['image/heif', '.heif'],
])

// 内置规则的最后一层兜底：docs/PROMPT_RULES.md 读不到时才用。
const FALLBACK_RULES = `你是 AI 提示词工程师。铁律：约束太多会让生成模型摆烂——主动作必须比保留条更响亮；模型对精确数字不敏感，强度用「轻微/明显/极强」这类程度词，只有边界判定类数字（色温 K 值、焦段 mm、比例）才写数值。
文生图提示词按七段写：①主体与动作状态 ②环境与场景 ③构图与镜头 ④光照与色温 ⑤材质与质感 ⑥画质与风格 ⑦负面排除。
每段都是可直接执行的描述，禁止「好看一点」「高级感」这类模糊说法；能相对尺寸锚定就不用绝对数值。`

const OUTPUT_SUBDIR = 'minimax-artifacts'

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('操作已取消'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('操作已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function clampInt(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function timestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
    '-',
    String(now.getMilliseconds()).padStart(3, '0'),
  ].join('')
}

function maskKey(key) {
  if (!key) return ''
  if (key.length <= 12) return `${key.slice(0, 3)}…${key.slice(-2)}`
  return `${key.slice(0, 6)}…${key.slice(-4)}`
}

function mediaTypeFor(file) {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.mp4') return 'video/mp4'
  if (ext === '.json') return 'application/json; charset=utf-8'
  return 'application/octet-stream'
}

function sessionWorkspace(exec) {
  const cwd = exec?.agent?.session?.header?.cwd
  return path.resolve(typeof cwd === 'string' && cwd.trim() !== '' ? cwd : process.cwd())
}

function workspaceOf(ctx, exec) {
  const direct = exec?.agent?.session?.header?.cwd
  if (typeof direct === 'string' && direct.trim() !== '') return path.resolve(direct)
  const agents = ctx.get?.('agents')
  const list = typeof agents?.list === 'function' ? agents.list() : []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const cwd = list[index]?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd.trim() !== '') return path.resolve(cwd)
  }
  const fallback = ctx.get?.('workingDirectory')?.defaultDirectory
  return path.resolve(typeof fallback === 'string' && fallback.trim() !== '' ? fallback : homedir())
}

function renderJson(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

// ---------------------------------------------------------------------------
// 配置 / 路径
// ---------------------------------------------------------------------------

function createRuntime(ctx, config) {
  const overrides = {}
  const current = () => ({ ...config, ...overrides })

  const apiKeyOf = () => (current().apiKey || process.env.MINIMAX_API_KEY || '').trim()

  function requireKey() {
    const key = apiKeyOf()
    if (key === '') {
      throw new Error(
        '尚未配置 MiniMax API Key：在「MiniMax 创作台」面板的设置里填写并保存，或调用 minimax_config 工具传入 api_key，或设置环境变量 MINIMAX_API_KEY。',
      )
    }
    return key
  }

  function baseUrl() {
    return BASE_URLS[current().region] ?? BASE_URLS.cn
  }

  function status() {
    const conf = current()
    return {
      plugin: name,
      hasKey: apiKeyOf() !== '',
      apiKeyMasked: maskKey(apiKeyOf()),
      keySource: conf.apiKey ? 'config' : apiKeyOf() ? 'env' : 'none',
      region: conf.region,
      baseUrl: baseUrl(),
      imageModel: conf.imageModel,
      videoModel: conf.videoModel,
      outputDir: resolveRoot(ctx, conf).base,
      rulesPath: conf.rulesPath,
      promptEnhanceDefault: true,
      limits: {
        imageRatios: IMAGE_RATIOS,
        areas: AREAS,
        videoRatios: VIDEO_RATIOS,
        videoResolutions: ['768P', '2K'],
        videoDuration: [4, 15],
      },
    }
  }

  async function persist(patch) {
    const entry = ctx.fiber?.entry
    const editor = ctx.get('configEditor')
    if (entry === undefined || editor === undefined) {
      // 保存不了也要让本次会话可用：写进运行时覆盖层，并如实报告。
      Object.assign(overrides, patch)
      return { persisted: false, reason: '当前 profile 没有 configEditor，改动只在本进程内生效' }
    }
    await editor.edit(entry, (currentConfig) => ({ ...currentConfig, ...patch }))
    Object.assign(overrides, patch)
    return { persisted: true }
  }

  return { current, apiKeyOf, requireKey, baseUrl, status, persist }
}

function resolveRoot(ctx, config, exec) {
  const configured = (config.outputDir || '').trim()
  const base = configured ? path.resolve(configured) : path.join(workspaceOf(ctx, exec), OUTPUT_SUBDIR)
  return {
    base,
    images: path.join(base, 'images'),
    videos: path.join(base, 'videos'),
    references: path.join(base, 'references'),
  }
}

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true })
  return dir
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function requestJson(runtime, options) {
  const conf = runtime.current()
  const key = runtime.requireKey()
  const controller = new AbortController()
  const timeout = Number(options.timeoutMs ?? conf.requestTimeoutMs) || 600000
  const timer = setTimeout(() => controller.abort(), timeout)
  const relayAbort = () => controller.abort()
  options.signal?.addEventListener('abort', relayAbort, { once: true })

  try {
    const response = await fetch(`${runtime.baseUrl()}${options.path}`, {
      method: options.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
    const text = await response.text()
    let payload
    try {
      payload = text === '' ? {} : JSON.parse(text)
    } catch {
      payload = { raw: text }
    }
    if (!response.ok) {
      const detail = payload?.error?.message ?? payload?.raw ?? `HTTP ${response.status}`
      const code = payload?.error?.http_code ?? String(response.status)
      throw new Error(`MiniMax 接口返回 ${code}（${options.method ?? 'GET'} ${options.path}）：${detail}`)
    }
    return payload
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`MiniMax 请求超时（${Math.round(timeout / 1000)}s）：${options.path}`)
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', relayAbort)
  }
}

async function downloadFile(url, target, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`下载生成结果失败：HTTP ${response.status}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  await writeFile(target, buffer)
  return buffer.length
}

// ---------------------------------------------------------------------------
// 生图
// ---------------------------------------------------------------------------

// 参考图统一成接口要求的形状：{ image_url }。
// 支持本地路径（读成 data URI）、公网 URL、mm_file:// 引用和现成的 data URI。
async function toReferenceImage(value) {
  const input = String(value ?? '').trim()
  if (input === '') return null
  if (/^https?:\/\//i.test(input) || /^data:[a-z]+\//i.test(input) || /^mm_file:\/\//i.test(input)) {
    return { image_url: input, label: input.startsWith('data:') ? '（内联 data URI）' : input }
  }
  const absolute = path.resolve(input)
  const info = await stat(absolute).catch(() => null)
  if (info === null || !info.isFile()) throw new Error(`参考图不是文件：${absolute}`)
  const mediaType = REFERENCE_FORMATS.get(path.extname(absolute).toLowerCase())
  if (mediaType === undefined) {
    throw new Error(`不支持的参考图格式（JPG/PNG/WEBP/HEIC/HEIF）：${absolute}`)
  }
  if (info.size > REFERENCE_FILE_MAX_BYTES) {
    throw new Error(`参考图超过 64 MiB 单文件上限：${absolute}`)
  }
  const buffer = await readFile(absolute)
  return { image_url: `data:${mediaType};base64,${buffer.toString('base64')}`, label: absolute }
}

async function resolveReferenceImages(values) {
  const raw = Array.isArray(values) ? values : values === undefined || values === null ? [] : [values]
  const list = raw.filter((item) => typeof item === 'string' && item.trim() !== '')
  if (list.length > REFERENCE_LIMIT) {
    throw new Error(`参考图最多 ${REFERENCE_LIMIT} 张（当前 ${list.length} 张）`)
  }
  const images = []
  const sources = []
  let total = 0
  for (const value of list) {
    const item = await toReferenceImage(value)
    if (item === null) continue
    total += item.image_url.length
    if (total > REFERENCE_REQUEST_MAX_BYTES) {
      throw new Error('参考图总量超过 64 MiB（按 Base64 编码后计算），请减少张数或先压小尺寸')
    }
    images.push({ image_url: item.image_url })
    sources.push(item.label)
  }
  return { images, sources }
}

async function generateImages(ctx, runtime, options, exec) {
  const signal = exec?.signal
  const conf = runtime.current()
  const prompt = String(options.prompt ?? '').trim().slice(0, 30000)
  if (prompt === '') throw new Error('prompt 不能为空')

  const references = await resolveReferenceImages(options.images)
  const usesReference = references.images.length > 0

  const payload = {
    model: conf.imageModel,
    prompt,
    n: clampInt(options.n, 1, 10, 1),
    response_format: 'url',
    output_format: options.outputFormat === 'jpeg' || options.outputFormat === 'webp' ? options.outputFormat : 'png',
  }
  // 有参考图时走 /v1/images/edits：以这些图作为主体/场景依据生成新图。
  if (usesReference) payload.images = references.images

  const size = typeof options.size === 'string' ? options.size.trim() : ''
  if (size !== '' && size !== 'auto') {
    payload.size = size
  } else {
    payload.size = 'auto'
    const ratio = typeof options.aspectRatio === 'string' ? options.aspectRatio.trim() : ''
    if (ratio !== '' && ratio !== 'auto') payload.aspect_ratio = ratio
    payload.area = AREAS.includes(options.area) ? options.area : '2K'
  }

  // 关闭服务端 Prompt 增强时，比例必须具体（接口硬性要求）。
  // 图片编辑接口始终开启增强，没有 disable_prompt_enhanced 字段，传了会 400。
  if (options.promptEnhance === false && !usesReference) {
    payload.disable_prompt_enhanced = true
    if (payload.size === 'auto' && payload.aspect_ratio === undefined) payload.aspect_ratio = '16:9'
  }

  const result = await requestJson(runtime, {
    method: 'POST',
    path: usesReference ? '/v1/images/edits' : '/v1/images/generations',
    body: payload,
    signal,
    timeoutMs: conf.requestTimeoutMs,
  })

  const root = resolveRoot(ctx, conf, exec)
  const imagesDir =
    typeof options.outputDir === 'string' && options.outputDir.trim() !== ''
      ? path.resolve(options.outputDir.trim())
      : root.images
  await ensureDir(imagesDir)
  const ext = result.output_format === 'jpeg' ? 'jpg' : result.output_format || 'png'
  const stamp = timestamp()
  const files = []
  const items = Array.isArray(result.data) ? result.data : []

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (!item || item.error) {
      files.push({ index, error: item?.error?.message ?? '生成失败', code: item?.error?.code ?? '' })
      continue
    }
    const file = path.join(imagesDir, `${stamp}-${String(index).padStart(2, '0')}.${ext}`)
    try {
      const bytes = await downloadFile(item.url, file, signal)
      files.push({
        index,
        path: file,
        url: item.url,
        size: item.size,
        revisedPrompt: item.revised_prompt,
        bytes,
      })
    } catch (error) {
      files.push({ index, error: error instanceof Error ? error.message : String(error), url: item.url })
    }
  }

  const succeeded = files.filter((file) => file.error === undefined)
  if (succeeded.length === 0) {
    const firstError = files.find((file) => file.error)?.error ?? '未知原因'
    throw new Error(`本次没有图片生成成功：${firstError}`)
  }

  return {
    model: payload.model,
    prompt,
    mode: usesReference ? 'edit' : 'generate',
    referenceCount: references.images.length,
    references: references.sources,
    promptEnhanceForced: usesReference,
    aspectRatio: payload.aspect_ratio ?? '',
    area: payload.area ?? '',
    size: payload.size,
    outputFormat: ext,
    files,
    requestId: result.request_id,
    usage: result.usage,
  }
}

// ---------------------------------------------------------------------------
// 生视频
// ---------------------------------------------------------------------------

async function toMediaReference(value) {
  const input = String(value ?? '').trim()
  if (input === '') return null
  if (/^https?:\/\//i.test(input) || /^data:[a-z]+\//i.test(input) || /^mm_file:\/\//i.test(input)) return input
  const absolute = path.resolve(input)
  const info = await stat(absolute)
  if (!info.isFile()) throw new Error(`不是文件：${absolute}`)
  if (info.size > 30 * 1024 * 1024) throw new Error(`图片超过 30 MB 上限：${absolute}`)
  const buffer = await readFile(absolute)
  return `data:${mediaTypeFor(absolute)};base64,${buffer.toString('base64')}`
}

async function createVideoTask(runtime, options, signal) {
  const conf = runtime.current()
  const prompt = String(options.prompt ?? '').trim().slice(0, 7000)
  if (prompt === '') throw new Error('prompt 不能为空')

  const content = [{ type: 'text', text: prompt }]
  const first = await toMediaReference(options.firstFrame)
  const last = await toMediaReference(options.lastFrame)
  if (first !== null) content.push({ type: 'image_url', image_url: { url: first }, role: 'first_frame' })
  if (last !== null) content.push({ type: 'image_url', image_url: { url: last }, role: 'last_frame' })

  const payload = {
    model: conf.videoModel,
    content,
    duration: clampInt(options.duration, 4, 15, 6),
    resolution: options.resolution === '2K' ? '2K' : '768P',
    generate_audio: options.audio !== false,
  }

  if (first !== null || last !== null) {
    // 图生视频：比例由首/尾帧决定，接口恒为 adaptive。
    payload.ratio = 'adaptive'
  } else {
    const ratio = VIDEO_RATIOS.includes(options.ratio) ? options.ratio : '16:9'
    payload.ratio = ratio
  }

  const result = await requestJson(runtime, {
    method: 'POST',
    path: '/v2/video_generation',
    body: payload,
    signal,
  })
  if (!result.task_id) throw new Error('视频任务创建失败：响应中没有 task_id')
  return { taskId: result.task_id, payload }
}

async function queryVideoTask(runtime, taskId, signal) {
  const result = await requestJson(runtime, {
    method: 'GET',
    path: `/v2/query/video_generation/${encodeURIComponent(taskId)}`,
    signal,
  })
  return result.task ?? result
}

async function waitForVideo(conf, runtime, taskId, signal, onTick) {
  const timeout = Number(conf.videoTimeoutMs) || 900000
  const interval = Math.max(2000, Number(conf.pollIntervalMs) || 5000)
  const deadline = Date.now() + timeout
  let last = ''
  while (true) {
    if (Date.now() > deadline) {
      throw new Error(
        `等待超时（${Math.round(timeout / 1000)}s），任务 ${taskId} 可能仍在生成；稍后可用同一 task_id 查询。`,
      )
    }
    await sleep(interval, signal)
    const task = await queryVideoTask(runtime, taskId, signal)
    if (task.status !== last) {
      last = task.status
      onTick?.(task)
    }
    if (task.status === 'succeeded') return task
    if (task.status === 'failed' || task.status === 'cancelled') {
      const reason = task.error?.message ?? task.error?.code ?? '未知原因'
      throw new Error(`视频任务 ${taskId} ${task.status === 'failed' ? '失败' : '被取消'}：${reason}`)
    }
  }
}

async function downloadVideo(ctx, runtime, task, exec, outputDir) {
  const root = resolveRoot(ctx, runtime.current(), exec)
  const videosDir =
    typeof outputDir === 'string' && outputDir.trim() !== '' ? path.resolve(outputDir.trim()) : root.videos
  await ensureDir(videosDir)
  const file = path.join(videosDir, `${timestamp()}-${task.id ?? 'video'}.mp4`)
  const url = task.content?.url
  if (!url) throw new Error('任务成功但响应里没有成片地址（content.url）')
  const bytes = await downloadFile(url, file)
  return { path: file, url, bytes }
}

// ---------------------------------------------------------------------------
// 提示词优化
// ---------------------------------------------------------------------------

const OPTIMIZER_SYSTEM = `你是一位 AI 提示词工程师。用户会给你一份执行规范、目标模型的输出规格，以及一句话想法。

严格按规范改写：只输出提示词正文，不要解释、不要前后缀、不要 Markdown 代码块、不要分点编号。
想法信息不足时，按常识补足最合理的细节（时间、天气、机位、光源方向），不要反问用户。
规范里没有覆盖的取舍，服从"主体是否清楚、画面是否可信"这一个标准。`

const IMAGE_OUTPUT_SPEC = `目标：MiniMax-H3-Image 文生图（不是修图，不要写「你是一位…」这类角色指令，要写成描述性提示词）。
按以下顺序写成 5～7 句连贯中文，不要分点编号：
① 主体与动作/状态（谁、在做什么、神态与姿态）② 环境与场景（地点、前中后景、天气/时间）
③ 构图与镜头（机位、焦段 mm、景深与否、主体占比）④ 光照与色温（光源方向、软硬、色温 K）
⑤ 材质与质感（皮肤/布料/金属/玻璃的 PBR 质感词）⑥ 画质与风格（渲染器或胶片、颗粒、锐度）
⑦ 一句负面排除。总长控制在 200～450 字。`

const VIDEO_OUTPUT_SPEC = `目标：MiniMax-H3 文生视频（描述"会动的画面"，不是静态图）。
按以下顺序写成一段连贯中文，不要分点编号：
① 主体与开场动作 ② 环境与时间/天气 ③ 镜头运动（推/拉/摇/移/跟，起幅与落幅，可用 [运镜] 标注）
④ 光照与色温 ⑤ 动作节奏与时长感知（几秒内发生什么） ⑥ 一句负面排除。总长控制在 150～350 字。`

async function loadRules(config) {
  const custom = (config.rulesPath || '').trim()
  if (custom !== '') {
    try {
      const text = await readFile(custom, 'utf8')
      if (text.trim() !== '') return { text: text.slice(0, 60000), source: custom, chars: text.length }
    } catch {
      // 自定义规则读不到，继续用包内规则
    }
  }
  try {
    const text = await readFile(BUILTIN_RULES_PATH, 'utf8')
    if (text.trim() !== '') {
      return { text: text.slice(0, 60000), source: 'builtin:docs/PROMPT_RULES.md', chars: text.length }
    }
  } catch {
    // 包内规则缺失，落最后的兜底常量
  }
  return { text: FALLBACK_RULES, source: 'builtin-digest', chars: FALLBACK_RULES.length }
}

async function llmComplete(ctx, config, system, user, signal, maxTokens) {
  const llm = ctx.get('llm')
  if (llm === undefined || typeof llm.stream !== 'function') return null

  let provider = (config.optimizeProvider || '').trim()
  let model = (config.optimizeModel || '').trim()
  if (provider === '' || model === '') {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    provider = provider || selection?.provider || ''
    model = model || selection?.model || ''
  }
  if (provider === '' || model === '') return null

  let text = ''
  const chunks = llm.stream({
    provider,
    model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    maxTokens,
    temperature: 0.7,
    signal,
  })
  for await (const chunk of chunks) {
    if (chunk?.type === 'text-delta') text += chunk.text
    if (chunk?.type === 'finish' && chunk.reason?.kind === 'error') {
      throw new Error(chunk.reason.failure?.message ?? '模型调用失败')
    }
    if (chunk?.type === 'finish' && chunk.reason?.kind === 'aborted') throw new Error('模型调用已取消')
  }
  const trimmed = text.trim()
  return trimmed === '' ? null : { text: trimmed, provider, model }
}

// 本地兜底：把想法按七段结构编译成描述性提示词，不依赖任何模型。
function compilePrompt(idea, options) {
  const target = options.target === 'video' ? 'video' : 'image'
  const subject = idea.trim().replace(/[。；;]+$/u, '')
  const ratio = options.aspectRatio && options.aspectRatio !== 'auto' ? options.aspectRatio : ''
  const style = (options.style || '').trim()

  if (target === 'video') {
    const parts = [
      `画面主体：${subject}。`,
      '开场为静态定场，主体随后进入连续动作，动作有起因、过程与收势，不出现跳切。',
      '镜头：起幅中景，缓慢推近至近景，落幅稳定，景深适中，主体始终位于画面视觉中心。',
      '光照：主光来自侧前方，轮廓光勾勒边缘，色温约 5600K，明暗过渡自然。',
      '质感：真实物理材质，皮肤保留细微纹理，布料有自然褶皱与垂坠，金属与玻璃有正确的反射与高光。',
      `时长节奏：约 ${clampInt(options.duration, 4, 15, 6)} 秒内完成上述动作，节奏均匀，不加速、不慢放。`,
      ratio ? `画幅比例 ${ratio}，构图按该比例安排主体位置。` : '',
      style ? `风格：${style}。` : '',
      '画面中不出现文字、水印、logo、边框与多余分屏。',
    ]
    return parts.filter(Boolean).join('')
  }

  const parts = [
    `画面主体：${subject}。`,
    '场景：主体所处的环境具体可信，前中后景层次分明，背景元素服务于主体而非抢戏。',
    '构图与镜头：中景，35mm 焦段等效视角，主体约占画面高度的三分之二，轻微浅景深使背景柔和虚化。',
    '光照：主光自画面左前方 45 度入射，柔光箱质感，暗部由环境反射光提亮，整体色温约 5600K，过渡自然无死黑与死白。',
    '材质：皮肤保留毛孔与细微红润，布料有真实织纹与褶皱，高光与反射符合物理规律（Roughness 中等，无塑料感）。',
    '画质：照片级真实渲染，细节锐利，噪点克制，色彩统一不溢出。',
    style ? `风格：${style}。` : '',
    '画面中不出现文字、水印、logo、畸形手指、多余肢体与明显拼接痕迹。',
  ]
  if (ratio) parts.splice(6, 0, `画幅比例 ${ratio}。`)
  return parts.filter(Boolean).join('')
}

async function optimizePrompt(ctx, runtime, options, signal) {
  const config = runtime.current()
  const target = options.target === 'video' ? 'video' : 'image'
  const idea = String(options.idea ?? '').trim()
  if (idea === '') throw new Error('idea 不能为空')

  const rules = await loadRules(config)
  const spec = target === 'video' ? VIDEO_OUTPUT_SPEC : IMAGE_OUTPUT_SPEC
  const hints = []
  if (options.aspectRatio) hints.push(`画幅比例：${options.aspectRatio}`)
  if (options.style) hints.push(`风格偏好：${options.style}`)
  if (options.notes) hints.push(`补充要求：${options.notes}`)

  const user = [
    '【规则文档】',
    rules.text,
    '',
    '【输出规格】',
    spec,
    '',
    '【用户想法】',
    idea,
    hints.length > 0 ? `\n【附加约束】\n${hints.join('\n')}` : '',
    '',
    '现在只输出提示词正文。',
  ].join('\n')

  let result = null
  let source = 'llm'
  let modelLabel = ''
  try {
    result = await llmComplete(ctx, config, OPTIMIZER_SYSTEM, user, signal, 1600)
    if (result !== null) modelLabel = `${result.provider}/${result.model}`
  } catch (error) {
    result = null
    source = 'fallback'
    ctx.logger?.warn?.(`[${name}] 提示词优化走模型失败，改用本地编译：${error instanceof Error ? error.message : String(error)}`)
  }

  if (result === null) {
    return {
      target,
      prompt: compilePrompt(idea, options),
      source: 'compiled',
      rulesSource: rules.source,
      rulesChars: rules.chars,
      note: '未使用模型改写：当前 profile 没有可用的 llm 服务或模型调用失败，已按内置骨架本地编译。',
    }
  }

  return {
    target,
    prompt: result.text,
    source,
    model: modelLabel,
    rulesSource: rules.source,
    rulesChars: rules.chars,
  }
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function createTools(ctx, runtime) {
  const tools = []
  const sharedOutput = {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => renderJson(value),
  }

  tools.push(
    defineTool({
      name: 'minimax_image_generate',
      description:
        'Generate images with MiniMax-H3-Image, download them into the workspace, and return local file paths. Pass images=[...] to run in reference mode: the call goes to the image-edits endpoint, which keeps the subject/scene of the references (1-16 images, character or style consistency). Set optimize=true to first rewrite the prompt with the bundled prompt-engineering rules, or call minimax_prompt_optimize yourself and pass the finished prompt.',
      parameters: {
        prompt: { type: 'string', required: true, description: 'Image prompt. Pass the final prompt, or a rough idea when optimize=true. In reference mode, describe the change you want while referring to the references.' },
        images: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Reference images (0-16): absolute file paths, https URLs, or data URIs. When non-empty the call uses /v1/images/edits, so the output keeps the referenced subject. Local files are read and sent inline; JPG/PNG/WEBP/HEIC/HEIF, <=64 MiB per file and <=64 MiB total.',
        },
        optimize: {
          type: 'boolean',
          description: 'Rewrite prompt with the bundled prompt-engineering rules before generating (uses the configured model). Defaults to false.',
        },
        aspect_ratio: {
          type: 'string',
          description: 'Output aspect ratio such as 16:9, 3:4, 21:9, or auto (server decides). Ignored when size is a concrete WxH.',
        },
        area: { type: 'string', description: 'Output area tier: 1K, 2K (default), or 4K. Ignored when size is a concrete WxH.' },
        size: { type: 'string', description: 'Concrete WxH size such as 2720x1536. Overrides aspect_ratio and area.' },
        n: { type: 'integer', description: 'Number of images, 1-10. Defaults to 1.' },
        prompt_enhance: {
          type: 'boolean',
          description:
            'Keep the server-side prompt enhancer on. Defaults to true, or false when optimize=true so the optimized prompt is sent verbatim. Ignored in reference mode: the image-edits endpoint always enhances the prompt.',
        },
        output_dir: { type: 'string', description: 'Absolute output directory. Defaults to <workspace>/minimax-artifacts/images.' },
      },
      output: sharedOutput,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const signal = exec?.signal
        const config = runtime.current()
        let prompt = String(args.prompt ?? '')
        let optimized = null

        if (args.optimize === true) {
          optimized = await optimizePrompt(
            ctx,
            runtime,
            {
              idea: prompt,
              target: 'image',
              aspectRatio: args.aspect_ratio,
              notes: args.size ? `目标尺寸 ${args.size}` : '',
            },
            signal,
          )
          prompt = optimized.prompt
        }

        const result = await generateImages(
          ctx,
          runtime,
          {
            prompt,
            images: args.images,
            aspectRatio: args.aspect_ratio,
            area: args.area,
            size: args.size,
            n: args.n,
            promptEnhance:
              args.prompt_enhance === undefined ? args.optimize !== true : args.prompt_enhance !== false,
            outputDir: args.output_dir,
          },
          exec,
        )

        return {
          ok: true,
          model: result.model,
          mode: result.mode,
          referenceCount: result.referenceCount,
          references: result.references,
          prompt: result.prompt,
          optimizedPrompt: optimized?.prompt ?? null,
          optimizeSource: optimized?.source ?? null,
          aspectRatio: result.aspectRatio,
          area: result.area,
          images: result.files,
          requestId: result.requestId,
          usage: result.usage,
        }
      },
    }),
  )

  tools.push(
    defineTool({
      name: 'minimax_video_generate',
      description:
        'Generate a video with MiniMax-H3, poll the async task, download the MP4 into the workspace, and return its local path. Supports text-to-video and first/last-frame image-to-video.',
      parameters: {
        prompt: { type: 'string', required: true, description: 'Video prompt describing motion: subject, action, camera move, lighting.' },
        duration: { type: 'integer', description: 'Clip length in whole seconds, 4-15. Defaults to 6.' },
        resolution: { type: 'string', description: '768P (default) or 2K.' },
        ratio: { type: 'string', description: 'Aspect ratio for text-to-video: 16:9 (default), 9:16, 1:1, 4:3, 3:4, 21:9. Ignored for image-to-video.' },
        first_frame: { type: 'string', description: 'First-frame image: absolute path, https URL, or data URI.' },
        last_frame: { type: 'string', description: 'Last-frame image: absolute path, https URL, or data URI.' },
        generate_audio: { type: 'boolean', description: 'Include generated audio. Defaults to true.' },
        wait: { type: 'boolean', description: 'Wait for completion and download the file. Defaults to true; false returns the task_id immediately.' },
        task_id: { type: 'string', description: 'Skip creation and only query this existing task id.' },
        output_dir: { type: 'string', description: 'Absolute output directory. Defaults to <workspace>/minimax-artifacts/videos.' },
      },
      output: sharedOutput,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const signal = exec?.signal
        const config = runtime.current()

        if (typeof args.task_id === 'string' && args.task_id.trim() !== '') {
          const task = await queryVideoTask(runtime, args.task_id.trim(), signal)
          if (task.status !== 'succeeded') return { ok: task.status === 'queued' || task.status === 'running', taskId: task.id, status: task.status }
          const file = await downloadVideo(ctx, runtime, task, exec, args.output_dir)
          return { ok: true, taskId: task.id, status: 'succeeded', video: file, usage: task.usage }
        }

        const created = await createVideoTask(
          runtime,
          {
            prompt: args.prompt,
            duration: args.duration,
            resolution: args.resolution,
            ratio: args.ratio,
            firstFrame: args.first_frame,
            lastFrame: args.last_frame,
            audio: args.generate_audio,
          },
          signal,
        )

        if (args.wait === false) {
          return { ok: true, taskId: created.taskId, status: 'submitted', request: created.payload }
        }

        const task = await waitForVideo(config, runtime, created.taskId, signal)
        const file = await downloadVideo(ctx, runtime, task, exec, args.output_dir)
        return {
          ok: true,
          taskId: created.taskId,
          status: 'succeeded',
          video: file,
          resolution: task.resolution,
          duration: task.duration,
          ratio: task.ratio,
          usage: task.usage,
        }
      },
    }),
  )

  tools.push(
    defineTool({
      name: 'minimax_prompt_optimize',
      description:
        'Rewrite a rough idea into a production-ready prompt following the the prompt-engineering rules (bundled docs/PROMPT_RULES.md, or the configured rules path), using the session model. Returns the prompt text plus its source. Use it for image prompts before minimax_image_generate.',
      parameters: {
        idea: { type: 'string', required: true, description: "The user's rough idea, in any language." },
        target: { type: 'string', description: 'image (default) or video.' },
        aspect_ratio: { type: 'string', description: 'Planned aspect ratio, folded into the prompt.' },
        style: { type: 'string', description: 'Optional style preference or negative constraint list.' },
        notes: { type: 'string', description: 'Extra constraints to respect.' },
      },
      output: sharedOutput,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const result = await optimizePrompt(ctx, runtime, args, exec?.signal)
        return { ok: true, ...result }
      },
    }),
  )

  tools.push(
    defineTool({
      name: 'minimax_config',
      description:
        'Read or update the MiniMax API configuration: API key, region (cn/global), output directory, and the prompt rules file path. Omit every field to report the current status.',
      parameters: {
        api_key: { type: 'string', description: 'New MiniMax API key. Stored in the plugin config of this profile.' },
        region: { type: 'string', description: 'cn (api.minimax.cn) or global (api.minimax.io).' },
        output_dir: { type: 'string', description: 'Absolute output directory. Empty string restores the workspace default.' },
        rules_path: { type: 'string', description: 'Absolute path of the prompt rules markdown file (empty uses the bundled spec).' },
      },
      output: sharedOutput,
      isConcurrencySafe: () => true,
      async execute(args) {
        const patch = {}
        if (typeof args.api_key === 'string' && args.api_key.trim() !== '') patch.apiKey = args.api_key.trim()
        if (args.region === 'cn' || args.region === 'global') patch.region = args.region
        if (typeof args.output_dir === 'string') patch.outputDir = args.output_dir.trim()
        if (typeof args.rules_path === 'string' && args.rules_path.trim() !== '') patch.rulesPath = args.rules_path.trim()

        let save = null
        if (Object.keys(patch).length > 0) save = await runtime.persist(patch)
        return { ok: true, saved: save, status: runtime.status() }
      },
    }),
  )

  return tools
}

// ---------------------------------------------------------------------------
// Web 路由（面板用）
// ---------------------------------------------------------------------------

async function readJsonBody(req, limit = 2 * 1024 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (raw.trim() === '') return {}
  return JSON.parse(raw)
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function serveFile(req, res, filePath) {
  return stat(filePath).then((info) => {
    if (!info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return
    }
    const size = info.size
    const range = /^bytes=(\d*)-(\d*)$/u.exec(String(req.headers.range ?? '').trim())
    const type = mediaTypeFor(filePath)
    if (range !== null) {
      const start = range[1] === '' ? Math.max(0, size - Number(range[2] || 0)) : Number(range[1])
      const end = range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` })
        res.end()
        return
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Cache-Control': 'public, max-age=3600',
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      const stream = createReadStream(filePath, { start, end })
      stream.on('error', () => res.destroy())
      stream.pipe(res)
      return
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = createReadStream(filePath)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  }).catch(() => {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('not found')
  })
}

function registerRoutes(ctx, runtime) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) {
    ctx.logger?.info?.(`[${name}] 当前 profile 没有 webServer，Web 面板不可用（Agent 工具不受影响）`)
    return
  }

  const route = (routePath, handler) =>
    ctx.effect(() =>
      webServer.register({
        kind: 'exact',
        path: `${API_PREFIX}${routePath}`,
        handler,
      }),
    )

  route('/state', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
    const rules = await loadRules(runtime.current())
    sendJson(res, 200, { ...runtime.status(), rulesSource: rules.source, rulesChars: rules.chars })
  })

  route('/save-key', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    try {
      const body = await readJsonBody(req)
      const patch = {}
      if (typeof body.apiKey === 'string') patch.apiKey = body.apiKey.trim()
      if (body.region === 'cn' || body.region === 'global') patch.region = body.region
      if (typeof body.outputDir === 'string') patch.outputDir = body.outputDir.trim()
      if (typeof body.rulesPath === 'string' && body.rulesPath.trim() !== '') patch.rulesPath = body.rulesPath.trim()
      if (Object.keys(patch).length === 0) return sendJson(res, 400, { error: '没有要保存的字段' })
      const save = await runtime.persist(patch)
      sendJson(res, 200, { ok: true, save, state: runtime.status() })
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  route('/optimize', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    try {
      const body = await readJsonBody(req)
      const result = await optimizePrompt(ctx, runtime, body)
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  // 面板选本地图片 → 存到输出目录下的 references/，返回绝对路径给生成接口用。
  route('/reference', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    try {
      const body = await readJsonBody(req, 96 * 1024 * 1024)
      const dataUrl = String(body.dataUrl ?? '').trim()
      const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl)
      if (match === null) return sendJson(res, 400, { error: '参考图需要是 image/* 的 base64 data URI' })
      const mediaType = match[1].toLowerCase()
      const ext = REFERENCE_EXTENSIONS.get(mediaType)
      if (ext === undefined) return sendJson(res, 400, { error: `不支持的图片类型：${mediaType}` })
      const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
      if (buffer.length === 0) return sendJson(res, 400, { error: '参考图内容为空' })
      if (buffer.length > REFERENCE_FILE_MAX_BYTES) return sendJson(res, 400, { error: '参考图超过 64 MiB 上限' })
      const root = resolveRoot(ctx, runtime.current())
      await ensureDir(root.references)
      const file = path.join(root.references, `${timestamp()}-${Math.random().toString(36).slice(2, 7)}${ext}`)
      await writeFile(file, buffer)
      sendJson(res, 200, {
        ok: true,
        path: file,
        name:
          typeof body.name === 'string' && body.name.trim() !== ''
            ? body.name.trim().slice(0, 120)
            : path.basename(file),
        bytes: buffer.length,
        mediaUrl: `${API_PREFIX}/file?path=${encodeURIComponent(path.relative(root.base, file))}`,
      })
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  route('/image', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    try {
      const body = await readJsonBody(req)
      let prompt = String(body.prompt ?? '')
      let optimized = null
      if (body.optimize === true) {
        optimized = await optimizePrompt(ctx, runtime, {
          idea: prompt,
          target: 'image',
          aspectRatio: body.aspectRatio,
        })
        prompt = optimized.prompt
      }
      const result = await generateImages(ctx, runtime, {
        prompt,
        images: body.images,
        aspectRatio: body.aspectRatio,
        area: body.area,
        size: body.size,
        n: body.n,
        promptEnhance: body.promptEnhance !== false,
      })
      const root = resolveRoot(ctx, runtime.current())
      const files = result.files.map((file) => ({
        ...file,
        mediaUrl:
          file.path === undefined
            ? ''
            : `${API_PREFIX}/file?path=${encodeURIComponent(path.relative(root.base, file.path))}`,
      }))
      sendJson(res, 200, {
        ok: true,
        model: result.model,
        mode: result.mode,
        referenceCount: result.referenceCount,
        references: result.references,
        prompt: result.prompt,
        optimizedPrompt: optimized?.prompt ?? null,
        optimizeSource: optimized?.source ?? null,
        aspectRatio: result.aspectRatio,
        area: result.area,
        usage: result.usage,
        files,
      })
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  route('/video', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    try {
      const body = await readJsonBody(req)
      const created = await createVideoTask(runtime, {
        prompt: body.prompt,
        duration: body.duration,
        resolution: body.resolution,
        ratio: body.ratio,
        firstFrame: body.firstFrame,
        lastFrame: body.lastFrame,
        audio: body.audio,
      })
      sendJson(res, 200, { ok: true, taskId: created.taskId, status: 'submitted' })
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  route('/video-status', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
      const taskId = url.searchParams.get('taskId') ?? ''
      if (taskId === '') return sendJson(res, 400, { error: '缺少 taskId' })
      const task = await queryVideoTask(runtime, taskId)
      let video = null
      if (task.status === 'succeeded') {
        const root = resolveRoot(ctx, runtime.current())
        const existing = (await readdir(root.videos).catch(() => [])).find((file) => file.includes(task.id ?? taskId))
        if (existing !== undefined) {
          video = {
            path: path.join(root.videos, existing),
            mediaUrl: `${API_PREFIX}/file?path=${encodeURIComponent(path.join('videos', existing))}`,
          }
        } else {
          const downloaded = await downloadVideo(ctx, runtime, task)
          video = {
            path: downloaded.path,
            mediaUrl: `${API_PREFIX}/file?path=${encodeURIComponent(path.relative(root.base, downloaded.path))}`,
            bytes: downloaded.bytes,
          }
        }
      }
      sendJson(res, 200, {
        ok: task.status === 'succeeded',
        taskId: task.id ?? taskId,
        status: task.status,
        resolution: task.resolution,
        duration: task.duration,
        ratio: task.ratio,
        video,
        error: task.error ?? null,
      })
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  route('/file', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const relative = url.searchParams.get('path') ?? ''
    const root = resolveRoot(ctx, runtime.current()).base
    const target = path.resolve(root, relative)
    const normalizedRoot = path.resolve(root) + path.sep
    if (!target.startsWith(normalizedRoot)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('forbidden')
      return
    }
    serveFile(req, res, target)
  })
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

export function apply(ctx, config) {
  const runtime = createRuntime(ctx, config)
  for (const tool of createTools(ctx, runtime)) ctx.tools.register(tool)
  registerRoutes(ctx, runtime)

  const status = runtime.status()
  ctx.logger?.info?.(
    `[${name}] 已就绪：${status.imageModel} / ${status.videoModel}，接口 ${status.baseUrl}，输出目录 ${status.outputDir}` +
      (status.hasKey ? `，Key ${status.apiKeyMasked}` : '，尚未配置 API Key'),
  )
}

export const internals = {
  compilePrompt,
  generateImages,
  resolveReferenceImages,
  toReferenceImage,
  createVideoTask,
  optimizePrompt,
  resolveRoot,
  maskKey,
  clampInt,
}
