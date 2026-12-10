# dsh-minimax-media

> MiniMax H3 生图 / 生视频插件，用于 DeepSeek Harness（DSH）。
> 侧栏「MiniMax 创作台」面板 + 一组 Agent 工具，共用同一套宿主服务；提示词可以直接发送，也可以先按内置的提示词工程规范改写成结构化提示词。

## 功能

- **生图**：`MiniMax-H3-Image` 文生图，单次 1–10 张，按画幅比例 + 面积档位（1K / 2K / 4K）或直接指定 `宽x高`。
- **参考图**：给 1–16 张参考图就自动切到图片编辑接口（`/v1/images/edits`），按参考图保持人物、服装或场景一致——同一角色换场景、换动作、换镜头都能沿用原图。支持本地文件、公网 URL 与 `mm_file://` 引用。
- **生视频**：`MiniMax-H3`，文生视频与首帧 / 首尾帧图生视频，768P / 2K，4–15 秒，可选是否生成声音。任务异步，面板自动轮询，完成后直接播放。
- **提示词优化**：一句话想法 → 按 `docs/PROMPT_RULES.md` 的规范改写成结构化提示词（主体 / 场景 / 构图镜头 / 光照色温 / 材质质感 / 画质 / 负面排除）。用当前会话模型改写；模型不可用时退化为本地骨架编译，不会卡住流程。
- **Agent 工具**：同样的能力注册为 4 个工具，Agent 可以直接调用并把结果落到工作区。

| 工具 | 作用 |
| --- | --- |
| `minimax_image_generate` | 生图并下载到本地，返回文件路径；`images: [...]` 走参考图模式；`optimize: true` 时先生成优化后的提示词 |
| `minimax_video_generate` | 生视频（可带首/尾帧），轮询到完成后下载 MP4；`wait: false` 只返回 task_id |
| `minimax_prompt_optimize` | 把粗糙想法改写成结构化提示词，返回正文与规则来源 |
| `minimax_config` | 读/写 API Key、接口区域、输出目录、规则文件路径 |

## 安装

```bash
# 方式一：DSH 插件页 —— Plugins → Add plugin → 选择本目录
# 方式二：命令行侧（等价）
# 把本仓库目录作为本地 bundle 安装：plugin_manager install_bundle <本目录绝对路径>
```

安装后在侧栏点 **MiniMax 创作台**。

## 快速开始

1. 粘贴 MiniMax 开放平台的 API Key，选接口区域（`cn` = `api.minimax.cn`，`global` = `api.minimax.io`），保存。
2. 写一句想法 → **按规范优化提示词** → 检查改写结果 → **生成**。
3. 想让角色或场景保持一致：在「参考图」里加图（面板选文件，或 Agent 直接传路径），再描述要改成什么。
4. 也可以完全不进面板：直接对 Agent 说「用这张图做参考，画一张……」，它会调用工具。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `apiKey` | 空 | 也可用环境变量 `MINIMAX_API_KEY`；**不要提交到仓库** |
| `region` | `cn` | `cn` / `global` |
| `imageModel` | `MiniMax-H3-Image` | 可换 `MiniMax-H3-Image-Highspeed` |
| `videoModel` | `MiniMax-H3` | 也可用 `-Highspeed` / `-Lite` / `-Max`（后三者不支持 2K） |
| `outputDir` | 空 | 为空时落到 `<工作区>/minimax-artifacts` |
| `rulesPath` | 空 | 空 = 用包内 `docs/PROMPT_RULES.md`；填路径则改用你自己的规则文件 |
| `optimizeProvider` / `optimizeModel` | 空 | 为空时用当前默认模型 |
| `requestTimeoutMs` | 600000 | 生图接口服务端最长等 600 秒 |
| `videoTimeoutMs` / `pollIntervalMs` | 900000 / 5000 | 视频轮询总超时与间隔 |

覆盖默认值：在你自己的 profile 的 `cordis.patch.yml` 里按 `id: minimax-media` 写一份配置即可。

## 安全

- API Key 只保存在**本机 profile 的插件配置**里（面板保存时写入），插件包内不含任何密钥；面板只显示掩码。
- 浏览器侧永远拿不到明文 Key：所有接口调用都在宿主进程内完成。
- 生成结果会先下载到本地再展示，因为 MiniMax 的图片链接 24 小时后过期。

## 已知限制

- 生图接口不支持幂等：超时重试会重新生成并计费，插件不做自动重试。
- 参考图：1–16 张，JPG/PNG/WEBP/HEIC/HEIF，单张 ≤ 64 MiB、请求体总量 ≤ 64 MiB（按 Base64 编码后计算）。本地文件是内联发送的，图太大请先压小或改用公网 URL。
- 参考图模式走图片编辑接口，该接口**始终开启**服务端 Prompt 增强，没有「直出」开关，向量化改写见返回的 `revisedPrompt`。
- 不支持 mask 局部编辑、透明背景与预览图。
- 视频任务最慢要几分钟；面板关闭后任务仍在服务端跑，可用同一 `task_id` 继续查询。
- 生成内容受平台内容安全策略约束，失败的那一张单独报错，不影响其余张。

## 目录

```
index.js              宿主半边：API 调用、工具注册、面板用的 HTTP 路由
client.js             浏览器半边：侧栏面板（React，无构建步骤）
cordis.patch.yml      bundle patch（默认配置，不含密钥）
docs/DETAIL.md        插件详情页
docs/PROMPT_RULES.md  面向 AI 的提示词工程执行规范（优化器的注入内容）
locale/{en,zh}.json   插件页标题与描述
icon.svg              侧栏图标
```

## 接口

官方文档：[生图](https://platform.minimax.cn/docs/api-reference/image-generation-h3-generations) · [生视频](https://platform.minimax.cn/docs/api-reference/video-generation-v2-create)

- `POST /v1/images/generations`（同步）
- `POST /v2/video_generation` + `GET /v2/query/video_generation/{task_id}`（异步）

## 许可

MIT。侧栏面板注册与同源路由的写法参考了 MIT 许可的 [dsh-posterflow-ai](https://github.com/Something11235/dsh-posterflow-ai)（仅通用写法，无逐行复制）。
