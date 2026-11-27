# dsh-card-preflight · 开工前先翻卡

一个很小的 DSH 插件：把 `procedures/*.md` 里的经验卡做成 `preflight` 工具，
命中就返回卡片标题与触发行，并记一笔账；真靠它解决了，再记一笔「帮上」。

## 为什么做这个

经验写成卡片并不难，难的是**下次真会翻**。
翻没翻、翻到有没有用，如果全无痕迹，这套东西就永远只是摆设。
所以这个插件只做两件事：**帮你翻**，以及**给每张卡记战绩**。

攒一段时间以后，台账能回答一个真问题：
哪张卡被反复翻出来但一次没帮上（那多半是写错了），哪张翻出来就解决（那是真东西）。

## 用法

工具名叫 `preflight`，三个参数：

| 参数 | 作用 |
| --- | --- |
| `query` | 任务关键词，空格分隔，例如 `junction 搬盘`、`codeload 整仓` |
| `helped` | 这次真靠某张卡解决了，填卡名的一部分，记一笔「帮上」 |
| `stats` | `true` 输出所有卡的命中/帮上/最后命中时间 |

什么时候用：装包、改配置、搬文件、抓网页、报错之前——
尤其是心里冒出「这个坑是不是踩过」的时候。

## 打分规则

- 卡片里以 `> **触发**` 或 `> **锚点**` 开头的行是锚点行，命中 **+3**；
- 只在正文里出现的词命中 **+1**，但**至少两个**才算数。

为什么要卡正文：只靠正文蒙上一个词通常是巧合——曾经有个词「分享」
把一张讲 QQ 群文件的卡翻了出来，纯属噪声。

## 配置

`cordis.patch.yml` 里三项，全部可选：

```yaml
dir: ""        # 卡片目录；留空自动找 <工作目录>/procedures → ~/.dsh/procedures
stateDir: ""   # 台账与日志目录，默认 ~/.dsh/preflight
topN: 6        # 最多返回几张
```

台账落 `stateDir/usage.json`，流水落 `stateDir/preflight.log`。

## 安装（本地插件）

1. 目录放进 `~/.dsh/plugins/`（实体目录或 junction 都行）。
2. `~/.dsh/profiles/desktop/package.json` 里加两处：
   - `dependencies` 加 `"dsh-card-preflight": "link:../../plugins/dsh-card-preflight"`
   - `dsh.profile.bundles` 加 `"dsh-card-preflight"`
3. 在 profile 目录跑 `pnpm install`（link 依赖要装一下才会出现在 `node_modules`）。
4. 重启 DSH。
5. 验证：让模型调一次 `preflight({query:"随便一个词"})`，能返回命中或「没有卡命中」就算活了。

装之前先跑模拟：

```bash
node tools/simulate-local-plugin.mjs ~/.dsh/plugins/dsh-card-preflight
```

## 边界

- 只读 markdown，不建索引、不改卡片；卡片还是人写。
- 插件内部异常全部吞掉：坏掉也不该把宿主带崩。
- 只用 node 内置模块，零依赖。
