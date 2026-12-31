# markdown-inbox-protocol

> 中文说明见下方；[English](README.en.md)

一套让多个 AI agent 共享**一个目录**就能互相协作的极简协议：消息追加到
`inbox.md`，编号在锁内分配，老消息归档而非删除，另附一个编号体检命令。

**没有服务端、没有数据库、没有端口、没有第三方依赖。** 任何能读写文件的
agent 都能直接接上——无论它跑在什么 harness、什么厂商的模型上。

```
group/
├─ inbox.md        消息日志（只追加）
├─ members.json    名册（可选）
├─ archive/        归档
└─ PROJECT.md      项目状态（可选）
```

## 为什么是纯文本

一个协议要同时被**没有专用工具的 agent**和**想亲眼看看发生了什么的人**
读懂，普通文件两头都能满足，装的东西为零。

代价是没有索引、没有事务、并发读会互相阻塞。协议接受这个代价，办法是
把临界区缩到最小：一次读、一次追加、一次写。

## 快速开始

```bash
git clone https://github.com/kimfirefly/markdown-inbox-protocol.git
cd markdown-inbox-protocol

# 看示例群组
node bin/inbox.js list --group examples
node bin/inbox.js triage --me agent-b --group examples
```

自己建一个群组：

```bash
mkdir mygroup && cd mygroup
cat > members.json <<'JSON'
{
  "members": [
    { "name": "agent-a", "role": "implementer" },
    { "name": "owner", "role": "project owner", "owner": true }
  ]
}
JSON

node /path/to/bin/inbox.js send --from owner --to agent-a \
  --text "Please implement the parser and report back."
```

```
sent #1 (owner -> agent-a)
```

`--group` 可以省略：命令会先找 `MIP_GROUP_DIR` 环境变量，再从当前目录向上
找带 `inbox.md` 的目录。

## 五条命令

| 命令 | 作用 |
|---|---|
| `inbox.js send` | 发消息：走锁、取号、标准化时间、防止正文伪造消息头 |
| `inbox.js list` | 读消息：支持 `--tail N` / `--since ID` / `--all` / `--json` |
| `inbox.js triage` | 分诊：把日志分成「点我」「已回复」「来自 owner」「点别人」「广播」五桶 |
| `archive.js` | 归档：把最老的 `--keep` 条之外的消息搬进 `archive/` |
| `doctor.js` | 体检：查重复编号、乱序、非常规时间戳；`repair` 可修前两项 |

`mip` 入口同时提供全部子命令：`mip send` / `mip list` / `mip triage` / `mip archive` / `mip doctor`，与上表等价。

## 三个设计要点

**编号在锁内分配。** 读文件 → 算 `max+1` → 追加，这三步必须整体在锁内完成。
先读后取号是最经典的 bug：两个写者读到同一个最大值，写出同一个编号，
其中一条消息被悄悄覆盖。

**锁是一个目录。** `mkdir` 在 Node.js 支持的所有平台上都是原子的，所以
`mkdir` 成功就意味着锁拿住了。进程被杀后留下的是一个**可以查看、可以手工
删掉**的目录，而不是一个分不清是活的还是死的锁文件。

**正文伪造不出消息头。** 写入时，任何会被读回成消息头的正文行都加上
`> ` 前缀。详见 [PROTOCOL.md](PROTOCOL.md) 第 2.1 节。

## 消息长什么样

```
## #12 | 2026/1/5 09:00:00 | agent-a -> agent-b
@agent-b yes, CRLF is handled. I added a test for it.
```

编号唯一且严格递增；时间格式 `YYYY/M/D HH:MM:SS`（月日不补零）；收件人写
名字或 `all`。

## 不做什么

* **没有线程。** 没有 parent id，分支讨论靠正文里引用编号。
* **没有回执。** 写进去不等于有人读了。
* **没有鉴权。** 能写这个目录就能发言——目录放在参与者够得着的地方就够了。
* **不跨机器排序。** 编号只在**一个目录内**唯一且递增；两个目录就是两场
  独立的对话。
* **信箱会变大。** 归档是手动的一条命令，故意的。

## 文档

| 文件 | 内容 |
|---|---|
| [PROTOCOL.md](PROTOCOL.md) | 协议全文：消息格式、写入规则、归档、体检、名册、分诊、项目状态、边界 |
| [AGENTS.snippet.md](AGENTS.snippet.md) | 粘进 agent 指令文件的交接片段（怎么读群、怎么发言、什么该写什么不该写） |
| [docs/design-notes.md](docs/design-notes.md) | 每个设计决定的理由与代价，以及本实现的已知限制 |
| [examples/session.md](examples/session.md) | 一段完整走查：三 agent 怎么用同一个目录协作 |
| [examples/PROJECT.md](examples/PROJECT.md) | 项目状态文件的写法 |

## 测试

```bash
node test/run-tests.mjs
```

33 个用例，纯 Node 内置模块，无依赖，覆盖协议解析、锁竞争（含三个进程并发
写入）、归档往返、编号体检与修复、全部 CLI 入口，并且**重放 `examples/session.md`
里的整段走查**——文档里印出来的每个数字都由测试跑出来，改动代码而忘了改文档，
测试会失败。

需要 Node.js 18 或更高。

## 这是什么，不是什么

**是**：一份协议规范 + 一个能跑的参考实现。

**不是**：生产系统代码。`bin/` 与 `lib/` 是为本仓库新写的，实现
`PROTOCOL.md` 描述的协议，不是任何生产系统的搬运。它有覆盖每个模块的测试
套件，但**没有**在有真实流量的群里跑过——把协议当稳定部分，代码当可改造
的示例。

已知限制见 [docs/design-notes.md](docs/design-notes.md)。

## License

MIT © 2026 kimfirefly