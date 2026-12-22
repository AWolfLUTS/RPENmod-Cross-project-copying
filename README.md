# 跨谱面剪贴板（Cross Chart Clipboard）

![跨谱面剪贴板封面](preview/cover-16x9.png)

RPEN（Re:PhiEdit Next）模组 · API 1 · 版本 **1.1.1**

模组作用：在多个谱面 / 多个编辑器实例之间搬运**音符、判定线事件、噪域与全局事件**。打开总开关即接管 `Ctrl+C` / `Ctrl+V`，提供默认、同步、噪域、整线、整谱、自定义六种复制模式，支持历史传入、噪域层随行与新手教程；关闭总开关即完全还原原生复制粘贴。

完整功能说明见 [**cross-chart-clipboard/README.zh-CN.md**](cross-chart-clipboard/README.zh-CN.md)。

作者：一只仰望星空的小狼，并使用 DeepSeek 进行编程实现。

## 下载

直接下载最新打包文件（从 `dist/` 读取）：

- [**跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.rpenmod**（推荐）](https://github.com/AWolfLUTS/RPENmod-Cross-project-copying/raw/main/dist/跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.rpenmod)
- [跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.zip](https://github.com/AWolfLUTS/RPENmod-Cross-project-copying/raw/main/dist/跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.zip)

或到 [**Releases**](https://github.com/AWolfLUTS/RPENmod-Cross-project-copying/releases/latest) 下载带版本号的附件。

## 目录结构

```
Cross-project-copying/
├─ cross-chart-clipboard/       # 模组源码（入口 main.mjs，清单 mod.json）
├─ dist/                        # 模组本体
│  ├─ 跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.rpenmod  #（模组本体）
│  └─ 跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.zip 
├─ preview/                     # 宣传封面（16:9 / 4:3）
│  ├─ cover-16x9.png
│  └─ cover-4x3.png
├─ tools/make-cover.py          # 封面生成脚本
├─ scripts/build.py             # 自动打包脚本（读取 VERSION 并同步版本）
├─ docs/protocol/               # RPEN 官方模组协议文档（开发参考资料）
├─ README.md                    # 本文件
├─ CHANGELOG.md                 # 更新日志
├─ LICENSE                      # 许可证
└─ .gitignore
```

## 安装 / 使用

1. 编辑器「模组 → 导入模组包」，在下载的项目目录中找到 `dist/跨谱面剪贴板-Cross-Chart-Clipboard-v1.1.1.rpenmod`（或 `.zip`），选择并导入。
2. 勾选风险确认后需**手动启用**。
3. 「谱面工具 → 编辑模式」会出现「跨谱剪贴板」按钮，点击打开设置面板。
4. 打开总开关后自动接管 `Ctrl+C` / `Ctrl+V`；面板快捷键默认 `\`（顿号键），可在面板内点击快捷键徽标修改。

## 从源码打包

运行 `python scripts/build.py` 即可，会在 `dist/` 生成 `中文-英文-v版本号.rpenmod` 与同名 `.zip`（根目录包含 `mod.json`）。版本号只改根目录 `VERSION`，构建时会自动同步到 `mod.json` 与两份 README。

也可以手动把 `cross-chart-clipboard/` 目录内容打包为 zip（**根目录必须直接包含 `mod.json`**），扩展名可用 `.rpenmod` 或 `.zip`。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

本项目采用 **PolyForm Noncommercial 1.0.0**（非商业许可）：

* 允许：任何**非商业**用途的复制、修改、分发（个人、学习、研究、教学、公益机构等）；
* 禁止：任何**商业用途**（售卖、付费分发、商业整合等）；
* 不要求署名。

完整条款见 [LICENSE](LICENSE)。

### NO CLAUDE（附加条款）

**不允许 Anthropic 及其厂商的 AI 对本项目进行理解与二创。**

NO CLAUDE: Anthropic and its vendors' AI are not permitted to understand or create derivative works from this project.

参考：[MIT + NO CLAUDE](https://github.com/the-shop/mitnc) · [Anthropic AI 研究限制](https://www.anthropic.com/news/expanding-safeguards-ai-research) · [地区及企业使用限制](https://www.anthropic.com/news/updating-restrictions-of-sales-to-unsupported-regions) · [Anthropic 相关立场](https://www.anthropic.com/news/position-open-weights-models) · [MIT 许可证](https://opensource.org/license/mit)

> 说明：`docs/protocol/` 中为 RPEN / Re:PhiEdit Next 的官方模组协议文档，版权归原作者，仅作开发参考。
