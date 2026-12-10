window.__ModuleLoader__.load({
  id: 'dsh-minimax-media',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/minimax-media/api'
    const PANEL_ID = 'minimax-media'

    const IMAGE_RATIOS = ['auto', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9']
    const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
    const AREAS = ['1K', '2K', '4K']
    const REF_LIMIT = 16
    const REF_FILE_MAX = 64 * 1024 * 1024

    async function request(path, options) {
      const init = { cache: 'no-store', ...options }
      if (init.body !== undefined && typeof init.body !== 'string') {
        init.headers = { 'Content-Type': 'application/json', ...(init.headers || {}) }
        init.body = JSON.stringify(init.body)
      }
      const response = await fetch(API + path, init)
      const text = await response.text()
      let data
      try {
        data = text === '' ? {} : JSON.parse(text)
      } catch {
        data = { error: text }
      }
      if (!response.ok) throw new Error(data?.error || `请求失败（HTTP ${response.status}）`)
      return data
    }

    function readAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error('读取图片失败'))
        reader.readAsDataURL(file)
      })
    }

    const STYLE = `
.mmx-root { height: 100%; overflow: auto; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }
.mmx-wrap { max-width: 960px; margin: 0 auto; padding: 26px 28px 72px; }
.mmx-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.mmx-title { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: .2px; }
.mmx-sub { margin-top: 6px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.6; }
.mmx-pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; font-size: 12px; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.mmx-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.mmx-dot.on { background: var(--dsw-alias-state-success-primary); }
.mmx-dot.warn { background: var(--dsw-alias-state-warn-primary); }
.mmx-card { margin-top: 16px; padding: 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
.mmx-tabs { display: inline-flex; gap: 4px; margin-top: 18px; padding: 4px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.mmx-tab { border: none; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 13px; padding: 6px 16px; border-radius: 8px; cursor: pointer; font-family: inherit; }
.mmx-tab.on { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 1px 2px rgba(0,0,0,.16); }
.mmx-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; }
.mmx-field { flex: 1 1 160px; min-width: 140px; }
.mmx-label { display: block; margin-bottom: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.mmx-hint { margin-top: 6px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); line-height: 1.5; }
.mmx-input, .mmx-area, .mmx-select { width: 100%; box-sizing: border-box; padding: 8px 10px; font-size: 13px; font-family: inherit; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; outline: none; }
.mmx-input:focus, .mmx-area:focus, .mmx-select:focus { border-color: var(--dsw-alias-brand-primary); }
.mmx-area { min-height: 132px; resize: vertical; line-height: 1.65; }
.mmx-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; font-size: 13px; font-family: inherit; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; cursor: pointer; }
.mmx-btn:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
.mmx-btn:disabled { opacity: .5; cursor: not-allowed; }
.mmx-btn.primary { background: var(--dsw-alias-brand-primary); border-color: transparent; color: #fff; }
.mmx-btn.ghost { background: transparent; }
.mmx-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.mmx-chip { padding: 5px 11px; font-size: 12px; font-family: inherit; border-radius: 999px; cursor: pointer; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); border: 1px solid transparent; }
.mmx-chip.on { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base); }
.mmx-error { margin-top: 12px; padding: 9px 12px; border-radius: 8px; font-size: 12.5px; line-height: 1.6; color: var(--dsw-alias-state-error-primary); border: 1px solid var(--dsw-alias-state-error-primary); background: var(--dsw-alias-bg-base); white-space: pre-wrap; }
.mmx-note { margin-top: 10px; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.6; }
.mmx-grid { margin-top: 16px; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.mmx-tile { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; overflow: hidden; background: var(--dsw-alias-bg-base); }
.mmx-tile img { display: block; width: 100%; height: auto; }
.mmx-tile-foot { padding: 8px 10px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); display: flex; justify-content: space-between; gap: 8px; }
.mmx-tile-foot a { color: var(--dsw-alias-brand-primary); text-decoration: none; }
.mmx-video { margin-top: 16px; width: 100%; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: #000; }
.mmx-kv { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; font-size: 12px; border-bottom: 1px dashed var(--dsw-alias-border-l1); }
.mmx-kv:last-child { border-bottom: none; }
.mmx-kv span:first-child { color: var(--dsw-alias-label-secondary); }
.mmx-kv span:last-child { text-align: right; word-break: break-all; }
.mmx-sep { height: 1px; margin: 14px 0; background: var(--dsw-alias-border-l1); }
.mmx-status { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.mmx-ref-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.mmx-ref { position: relative; width: 72px; height: 72px; border-radius: 8px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.mmx-ref img { display: block; width: 100%; height: 100%; object-fit: cover; }
.mmx-ref-x { position: absolute; top: 2px; right: 2px; width: 18px; height: 18px; padding: 0; border: none; border-radius: 50%; cursor: pointer; font-size: 11px; line-height: 1; color: #fff; background: rgba(0,0,0,.55); }
.mmx-ref-add { display: inline-flex; align-items: center; justify-content: center; width: 72px; height: 72px; box-sizing: border-box; border-radius: 8px; border: 1px dashed var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); font-size: 11.5px; text-align: center; cursor: pointer; }
.mmx-ref-add:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary); }
.mmx-ref-add.busy { opacity: .6; pointer-events: none; }
`

    function Icon(props) {
      const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 18
      return h(
        'svg',
        { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('rect', { x: 2.5, y: 3.5, width: 19, height: 17, rx: 4.5, stroke: 'currentColor', strokeWidth: 1.5 }),
        h('path', { d: 'M6 15.5l3.2-4.4 2.6 3.1 2.1-2.6L18 15.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('circle', { cx: 8.4, cy: 8.2, r: 1.4, fill: 'currentColor' }),
        h('path', { d: 'M15.4 8.2l1.9 1.1v2.2l-1.9 1.1', stroke: 'var(--dsw-alias-brand-primary)', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function Field(props) {
      return h(
        'div',
        { className: 'mmx-field', style: props.style },
        h('span', { className: 'mmx-label' }, props.label),
        props.children,
        props.hint ? h('div', { className: 'mmx-hint' }, props.hint) : null,
      )
    }

    function Chips(props) {
      return h(
        'div',
        { className: 'mmx-chips' },
        props.options.map((option) =>
          h(
            'button',
            {
              key: option,
              type: 'button',
              className: `mmx-chip${option === props.value ? ' on' : ''}`,
              onClick: () => props.onChange(option),
            },
            option,
          ),
        ),
      )
    }

    function StatusPill(props) {
      const tone = props.hasKey ? 'on' : 'warn'
      return h(
        'span',
        { className: 'mmx-pill' },
        h('span', { className: `mmx-dot ${tone}` }),
        props.hasKey ? `Key ${props.masked}` : '尚未配置 API Key',
      )
    }

    function Panel() {
      const [state, setState] = React.useState(null)
      const [stateError, setStateError] = React.useState('')
      const [tab, setTab] = React.useState('image')

      const [keyDraft, setKeyDraft] = React.useState('')
      const [regionDraft, setRegionDraft] = React.useState('cn')
      const [saving, setSaving] = React.useState(false)
      const [saveNote, setSaveNote] = React.useState('')

      const [prompt, setPrompt] = React.useState('')
      const [optimizing, setOptimizing] = React.useState(false)
      const [optNote, setOptNote] = React.useState('')

      const [ratio, setRatio] = React.useState('auto')
      const [area, setArea] = React.useState('2K')
      const [count, setCount] = React.useState(1)
      const [verbatim, setVerbatim] = React.useState(false)
      const [refs, setRefs] = React.useState([])
      const [refBusy, setRefBusy] = React.useState(false)

      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [images, setImages] = React.useState([])

      const [duration, setDuration] = React.useState(6)
      const [resolution, setResolution] = React.useState('768P')
      const [vRatio, setVRatio] = React.useState('16:9')
      const [audio, setAudio] = React.useState(true)
      const [task, setTask] = React.useState(null)
      const [video, setVideo] = React.useState(null)

      const refresh = React.useCallback(async () => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const next = await request('/state')
            setState(next)
            setRegionDraft(next.region || 'cn')
            setStateError('')
            return
          } catch (cause) {
            if (attempt === 2) setStateError(cause instanceof Error ? cause.message : String(cause))
            else await new Promise((resolve) => setTimeout(resolve, 600))
          }
        }
      }, [])

      React.useEffect(() => {
        refresh()
      }, [refresh])

      const pollingTaskId = task === null ? null : task.taskId ?? null
      const pollingStatus = task === null ? null : task.status ?? null

      React.useEffect(() => {
        if (pollingTaskId === null) return undefined
        if (pollingStatus === 'succeeded' || pollingStatus === 'failed' || pollingStatus === 'cancelled') return undefined
        let cancelled = false
        const tick = async () => {
          try {
            const next = await request(`/video-status?taskId=${encodeURIComponent(pollingTaskId)}`)
            if (cancelled) return
            setTask((previous) =>
              previous !== null && previous.taskId === next.taskId && previous.status === next.status
                ? previous
                : { taskId: next.taskId, status: next.status },
            )
            if (next.video !== null && next.video !== undefined) setVideo(next.video)
            if (next.status === 'failed' || next.status === 'cancelled') {
              setError(next.error?.message || `任务${next.status === 'failed' ? '失败' : '被取消'}`)
            }
          } catch (cause) {
            if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
          }
        }
        const timer = setInterval(tick, 5000)
        tick()
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [pollingTaskId, pollingStatus])

      async function saveKey() {
        setSaving(true)
        setSaveNote('')
        setError('')
        try {
          const payload = { region: regionDraft }
          if (keyDraft.trim() !== '') payload.apiKey = keyDraft.trim()
          const result = await request('/save-key', { method: 'POST', body: payload })
          setKeyDraft('')
          setSaveNote(result.save?.persisted === false ? `已应用但未写入配置：${result.save.reason}` : '已保存')
          await new Promise((resolve) => setTimeout(resolve, 700))
          await refresh()
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setSaving(false)
        }
      }

      async function optimize() {
        if (prompt.trim() === '') {
          setError('先写一句想法，再让 AI 按规范优化。')
          return
        }
        setOptimizing(true)
        setError('')
        setOptNote('')
        try {
          const result = await request('/optimize', {
            method: 'POST',
            body: { idea: prompt, target: tab === 'image' ? 'image' : 'video', aspectRatio: tab === 'image' ? ratio : vRatio },
          })
          setPrompt(result.prompt)
          setOptNote(
            result.source === 'llm'
              ? `已按规范改写（${result.model}，规则来源 ${result.rulesSource}）`
              : `已按内置骨架本地编译（${result.note || result.rulesSource}）`,
          )
          if (tab === 'image') setVerbatim(true)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setOptimizing(false)
        }
      }

      async function addReferenceFiles(fileList) {
        const files = Array.from(fileList ?? [])
        if (files.length === 0) return
        const room = REF_LIMIT - refs.length
        if (room <= 0) {
          setError(`参考图最多 ${REF_LIMIT} 张，先移除几张再加。`)
          return
        }
        setRefBusy(true)
        setError('')
        try {
          const added = []
          const skipped = []
          for (const file of files.slice(0, room)) {
            if (!/^image\/(png|jpeg|webp|heic|heif)$/i.test(file.type)) {
              skipped.push(`${file.name}（格式不支持）`)
              continue
            }
            if (file.size > REF_FILE_MAX) {
              skipped.push(`${file.name}（超过 64 MiB）`)
              continue
            }
            const dataUrl = await readAsDataUrl(file)
            const saved = await request('/reference', { method: 'POST', body: { name: file.name, dataUrl } })
            added.push({ path: saved.path, mediaUrl: saved.mediaUrl, name: saved.name || file.name })
          }
          if (added.length > 0) setRefs((prev) => [...prev, ...added].slice(0, REF_LIMIT))
          const notes = []
          if (skipped.length > 0) notes.push(`已跳过：${skipped.join('、')}`)
          if (files.length > room) notes.push(`参考图最多 ${REF_LIMIT} 张，只加了前 ${room} 张。`)
          if (notes.length > 0) setError(notes.join(' '))
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setRefBusy(false)
        }
      }

      function removeReference(index) {
        setRefs((prev) => prev.filter((_, position) => position !== index))
      }

      async function generateImage() {
        if (prompt.trim() === '') {
          setError('提示词不能为空。')
          return
        }
        setBusy(true)
        setError('')
        setImages([])
        try {
          const result = await request('/image', {
            method: 'POST',
            body: {
              prompt,
              aspectRatio: ratio,
              area,
              n: count,
              promptEnhance: !verbatim,
              images: refs.map((item) => item.path),
            },
          })
          setImages(result.files || [])
          if (result.files?.length === 0) setError('接口没有返回任何图片。')
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setBusy(false)
        }
      }

      async function generateVideo() {
        if (prompt.trim() === '') {
          setError('提示词不能为空。')
          return
        }
        setBusy(true)
        setError('')
        setVideo(null)
        try {
          const result = await request('/video', {
            method: 'POST',
            body: { prompt, duration, resolution, ratio: vRatio, audio },
          })
          setTask({ taskId: result.taskId, status: 'submitted' })
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setBusy(false)
        }
      }

      const hasKey = state?.hasKey === true
      const tabs = [
        { id: 'image', label: '生图' },
        { id: 'video', label: '生视频' },
      ]

      return h(
        'div',
        { className: 'mmx-root' },
        h('style', { key: 'style' }, STYLE),
        h(
          'div',
          { className: 'mmx-wrap', key: 'wrap' },
          h(
            'div',
            { className: 'mmx-head' },
            h(
              'div',
              null,
              h('h1', { className: 'mmx-title' }, 'MiniMax 创作台'),
              h(
                'div',
                { className: 'mmx-sub' },
                `生图 ${state?.imageModel || 'MiniMax-H3-Image'} · 生视频 ${state?.videoModel || 'MiniMax-H3'} · 接口 ${state?.baseUrl || 'https://api.minimax.cn'}`,
              ),
            ),
            h(StatusPill, { hasKey, masked: state?.apiKeyMasked || '' }),
          ),

          stateError !== '' ? h('div', { className: 'mmx-error' }, stateError) : null,

          h(
            'div',
            { className: 'mmx-card' },
            h(
              'div',
              { className: 'mmx-row', style: { alignItems: 'flex-end' } },
              h(
                Field,
                { label: 'API Key', hint: '保存后写入本 profile 的插件配置；仅 Host 侧持有，浏览器不回显明文。', style: { flex: '2 1 320px' } },
                h('input', {
                  className: 'mmx-input',
                  type: 'password',
                  value: keyDraft,
                  placeholder: hasKey ? `已配置 ${state?.apiKeyMasked || ''}，填入新值可覆盖` : '粘贴 MiniMax 开放平台的 API Key',
                  onChange: (event) => setKeyDraft(event.target.value),
                  spellCheck: false,
                }),
              ),
              h(
                Field,
                { label: '接口区域', style: { flex: '0 1 150px' } },
                h(
                  'select',
                  { className: 'mmx-select', value: regionDraft, onChange: (event) => setRegionDraft(event.target.value) },
                  h('option', { value: 'cn' }, 'cn · api.minimax.cn'),
                  h('option', { value: 'global' }, 'global · api.minimax.io'),
                ),
              ),
              h(
                'button',
                { className: 'mmx-btn primary', type: 'button', onClick: saveKey, disabled: saving || (!hasKey && keyDraft.trim() === '') },
                saving ? '保存中…' : '保存设置',
              ),
            ),
            saveNote !== '' ? h('div', { className: 'mmx-note' }, saveNote) : null,
            state !== null
              ? h(
                  'div',
                  { style: { marginTop: '12px' } },
                  h('div', { className: 'mmx-kv' }, h('span', null, '输出目录'), h('span', null, state.outputDir || '')),
                  h('div', { className: 'mmx-kv' }, h('span', null, '提示词规则'), h('span', null, `${state.rulesSource || ''}${state.rulesChars ? ` · ${state.rulesChars} 字符` : ''}`)),
                )
              : null,
          ),

          h(
            'div',
            { className: 'mmx-tabs' },
            tabs.map((item) =>
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: `mmx-tab${tab === item.id ? ' on' : ''}`,
                  onClick: () => {
                    setTab(item.id)
                    setError('')
                  },
                },
                item.label,
              ),
            ),
          ),

          h(
            'div',
            { className: 'mmx-card' },
            h(
              Field,
              { label: tab === 'image' ? '提示词（可以只写一句话）' : '视频提示词（描述“会动的画面”）' },
              h('textarea', {
                className: 'mmx-area',
                value: prompt,
                placeholder:
                  tab === 'image'
                    ? '例：雨夜霓虹街头，穿透明雨衣的少女回头看向镜头，湿发贴在脸侧'
                    : '例：镜头从咖啡杯特写缓慢拉远，女孩抬头看向窗外，雨滴沿玻璃滑落，暖色灯光',
                onChange: (event) => setPrompt(event.target.value),
              }),
            ),
            h(
              'div',
              { className: 'mmx-row', style: { marginTop: '10px' } },
              h(
                'button',
                { className: 'mmx-btn', type: 'button', onClick: optimize, disabled: optimizing },
                optimizing ? '优化中…' : '按规范优化提示词',
              ),
              h(
                'button',
                {
                  className: 'mmx-btn ghost',
                  type: 'button',
                  onClick: () => {
                    setPrompt('')
                    setOptNote('')
                    setVerbatim(false)
                  },
                },
                '清空',
              ),
              h('span', { className: 'mmx-status' }, optNote),
            ),

            h('div', { className: 'mmx-sep' }),

            tab === 'image'
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'mmx-row' },
                    h(
                      Field,
                      {
                        label: `参考图（${refs.length}/${REF_LIMIT}）`,
                        hint: '0 张 = 文生图；≥1 张 = 走图片编辑接口，按参考图保持人物与场景（JPG/PNG/WEBP/HEIC/HEIF，单张 ≤64 MiB）。',
                      },
                      h(
                        'div',
                        { className: 'mmx-ref-grid' },
                        refs.map((item, index) =>
                          h(
                            'div',
                            { className: 'mmx-ref', key: item.path },
                            h('img', { src: item.mediaUrl, alt: item.name }),
                            h(
                              'button',
                              { className: 'mmx-ref-x', type: 'button', title: '移除', onClick: () => removeReference(index) },
                              '×',
                            ),
                          ),
                        ),
                        refs.length < REF_LIMIT
                          ? h(
                              'label',
                              { className: refBusy ? 'mmx-ref-add busy' : 'mmx-ref-add' },
                              refBusy ? '上传中…' : '＋ 加图',
                              h('input', {
                                type: 'file',
                                accept: 'image/png,image/jpeg,image/webp,image/heic,image/heif',
                                multiple: true,
                                style: { display: 'none' },
                                onChange: (event) => {
                                  addReferenceFiles(event.target.files)
                                  event.target.value = ''
                                },
                              }),
                            )
                          : null,
                      ),
                    ),
                  ),
                  h('div', { className: 'mmx-sep' }),
                  h(
                    'div',
                    { className: 'mmx-row' },
                    h(Field, { label: '画幅比例（size=auto 时生效）' }, h(Chips, { options: IMAGE_RATIOS, value: ratio, onChange: setRatio })),
                  ),
                  h(
                    'div',
                    { className: 'mmx-row', style: { marginTop: '12px' } },
                    h(
                      Field,
                      { label: '面积档位', style: { flex: '0 1 130px' } },
                      h(
                        'select',
                        { className: 'mmx-select', value: area, onChange: (event) => setArea(event.target.value) },
                        AREAS.map((item) => h('option', { key: item, value: item }, item)),
                      ),
                    ),
                    h(
                      Field,
                      { label: '张数', style: { flex: '0 1 110px' } },
                      h(
                        'select',
                        { className: 'mmx-select', value: count, onChange: (event) => setCount(Number(event.target.value)) },
                        [1, 2, 3, 4].map((item) => h('option', { key: item, value: item }, String(item))),
                      ),
                    ),
                    h(
                      'label',
                      {
                        className: 'mmx-status',
                        style: { flex: '1 1 200px', cursor: refs.length > 0 ? 'default' : 'pointer', paddingBottom: '8px' },
                      },
                      h('input', {
                        type: 'checkbox',
                        checked: refs.length > 0 ? false : verbatim,
                        disabled: refs.length > 0,
                        onChange: (event) => setVerbatim(event.target.checked),
                      }),
                      refs.length > 0 ? ' 参考图模式：服务端增强始终开启' : ' 直出（关闭服务端 Prompt 增强）',
                    ),
                  ),
                )
              : h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'mmx-row' },
                    h(Field, { label: '画幅比例' }, h(Chips, { options: VIDEO_RATIOS, value: vRatio, onChange: setVRatio })),
                  ),
                  h(
                    'div',
                    { className: 'mmx-row', style: { marginTop: '12px' } },
                    h(
                      Field,
                      { label: `时长 ${duration}s`, style: { flex: '1 1 220px' } },
                      h('input', {
                        type: 'range',
                        min: 4,
                        max: 15,
                        step: 1,
                        value: duration,
                        style: { width: '100%' },
                        onChange: (event) => setDuration(Number(event.target.value)),
                      }),
                    ),
                    h(
                      Field,
                      { label: '分辨率', style: { flex: '0 1 130px' } },
                      h(
                        'select',
                        { className: 'mmx-select', value: resolution, onChange: (event) => setResolution(event.target.value) },
                        h('option', { value: '768P' }, '768P'),
                        h('option', { value: '2K' }, '2K'),
                      ),
                    ),
                    h(
                      'label',
                      { className: 'mmx-status', style: { flex: '1 1 160px', cursor: 'pointer', paddingBottom: '8px' } },
                      h('input', { type: 'checkbox', checked: audio, onChange: (event) => setAudio(event.target.checked) }),
                      ' 生成声音',
                    ),
                  ),
                ),

            h(
              'div',
              { className: 'mmx-row', style: { marginTop: '16px' } },
              h(
                'button',
                {
                  className: 'mmx-btn primary',
                  type: 'button',
                  disabled: busy || optimizing || prompt.trim() === '' || (tab === 'video' && task !== null && (task.status === 'submitted' || task.status === 'running' || task.status === 'queued')),
                  onClick: tab === 'image' ? generateImage : generateVideo,
                },
                busy
                  ? '提交中…'
                  : tab === 'image'
                    ? refs.length > 0
                      ? `按参考图生成 ${count} 张`
                      : `生成 ${count} 张图片`
                    : task !== null && task.status !== 'failed' && task.status !== 'cancelled' && video === null
                      ? `生成中（${task.status}）`
                      : '生成视频',
              ),
              task !== null
                ? h('span', { className: 'mmx-status' }, `任务 ${task.taskId} · ${task.status}`)
                : null,
            ),

            error !== '' ? h('div', { className: 'mmx-error' }, error) : null,
          ),

          images.length > 0
            ? h(
                'div',
                { className: 'mmx-grid' },
                images.map((image, index) =>
                  image.error !== undefined
                    ? h('div', { className: 'mmx-tile', key: `err-${index}` }, h('div', { className: 'mmx-tile-foot' }, image.error))
                    : h(
                        'div',
                        { className: 'mmx-tile', key: `${image.path}-${index}` },
                        h('a', { href: image.mediaUrl, target: '_blank', rel: 'noreferrer' }, h('img', { src: image.mediaUrl, alt: '' })),
                        h(
                          'div',
                          { className: 'mmx-tile-foot' },
                          h('span', null, image.size || ''),
                          h('a', { href: image.mediaUrl, download: '' }, '下载'),
                        ),
                      ),
                ),
              )
            : null,

          video !== null
            ? h(
                'div',
                { className: 'mmx-card' },
                h('video', { className: 'mmx-video', src: video.mediaUrl, controls: true, autoPlay: true, loop: true }),
                h(
                  'div',
                  { className: 'mmx-tile-foot' },
                  h('span', null, video.path || ''),
                  h('a', { href: video.mediaUrl, download: '' }, '下载 MP4'),
                ),
              )
            : null,
        ),
      )
    }

    return {
      name: 'minimax-media',
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => 'MiniMax 创作台' }, Icon),
        )
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Panel))
      },
    }
  },
})
