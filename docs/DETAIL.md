# MiniMax 创作台

在 DeepSeek Harness 里直接调用 MiniMax 的生图与生视频能力：侧栏面板给人和 Agent 共用一套操作，提示词可以直接发送，也可以先按包内 docs/PROMPT_RULES.md 的规范改写成结构化提示词。

## 能做什么

- **生图**：`MiniMax-H3-Image`，文生图，单次 1–10 张，支持画幅比例 + 面积档位（1K / 2K / 4K）或直接指定 `宽x高`。
- **参考图**：给 1–16 张参考图时自动切到图片编辑接口（`/v1/images/edits`），按参考图保持人物、服装、场景的一致性。支持本地文件、公网 URL 与 `mm_file://` 引用；本地文件在 Host 侧读成 data URI 直接发，不落地到第三方。
- **生视频**：`MiniMax-H3`，文生视频与首帧 / 首尾帧图生视频，768P / 2K，4–15 秒，可选是否生成声音。任务异步，面板会自动轮询并在完成后播放成片。
- **提示词优化**：一句话想法 → 按内置规范改写成结构化提示词（主体 / 场景 / 构图镜头 / 光照色温 / 材质质感 / 画质 / 负面排除）。优先用当前会话模型改写，模型不可用时退化为本地骨架编译，不会卡住流程。
- **Agent 工具**：同样的能力注册为 `minimax_image_generate`、`minimax_video_generate`、`minimax_prompt_optimize`、`minimax_config`，Agent 可以直接调用并把结果落到工作区。

## 快速开始

1. 侧栏点开 **MiniMax 创作台**。
2. 在「API Key」里粘贴开放平台的 Key，选择接口区域（`cn` = `api.minimax.cn`，`global` = `api.minimax.io`），点「保存设置」。Key 保存在本 profile 的插件配置里，只在 Host 侧使用，浏览器不会回显明文。
3. 写一句想法 → 点「按规范优化提示词」→ 检查改写结果 → 点「生成」。
4. 需要保持角色或场景一致时，先在「参考图」里加 1–16 张图，再写「改成什么」。加图后按钮变为「按参考图生成」。

也可以完全不进面板：直接对 Agent 说「用 MiniMax 画一张……」，或「以这张图为参考画……」，它会调用插件工具。

## 配置项

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `apiKey` | 空 | 也可用环境变量 `MINIMAX_API_KEY` |
| `region` | `cn` | `cn` / `global` |
| `imageModel` | `MiniMax-H3-Image` | 可换 `MiniMax-H3-Image-Highspeed` |
| `videoModel` | `MiniMax-H3` | 也可用 `MiniMax-H3-Highspeed` / `-Lite` / `-Max`（后三者不支持 2K） |
| `outputDir` | 空 | 为空时落到 `<工作区>/minimax-artifacts` |
| `rulesPath` | 空 | 空 = 用包内的 `docs/PROMPT_RULES.md`（面向 AI 的执行规范）；填路径则改用你自己的规则文件 |
| `optimizeProvider` / `optimizeModel` | 空 | 为空时用当前默认模型 |
| `requestTimeoutMs` | 600000 | 生图接口服务端最长等 600 秒，不建议调低 |
| `videoTimeoutMs` / `pollIntervalMs` | 900000 / 5000 | 视频轮询总超时与间隔 |

## 已知限制

- 图片结果链接 24 小时过期，插件会立刻下载到本地；请以本地文件为准。
- 生图接口不支持幂等：超时重试会重新生成并计费。插件不做自动重试。
- 参考图 1–16 张，JPG/PNG/WEBP/HEIC/HEIF，单张 ≤ 64 MiB、请求体总量 ≤ 64 MiB（按 Base64 编码后算）；本地文件内联发送，过大的图请先压小或改用公网 URL。
- 参考图模式（图片编辑接口）始终开启服务端 Prompt 增强，面板上的「直出」开关在该模式下不可用。
- 不支持 mask 局部编辑、透明背景与预览图。
- 视频任务最慢要几分钟，面板关闭后任务仍在服务端跑，可用同一 `task_id` 继续查询。
- 生成内容受平台内容安全策略约束，失败的那一张会单独报错，不影响其余张。
