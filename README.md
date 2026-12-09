# dsh-ar-chaser

该收的钱拖了三个月，还是不好意思开口？

导入应收明细，每天给出一张「今天该催谁」清单，附微信/短信/邮件催款话术。

```bash
dsh plugin --profile web add dsh-ar-chaser
```

## 它解决什么问题

小生意的应收款不是没有账，而是没人愿意当那个开口催的人。账越拖越久，现金流越绷越紧，最后只能自己垫。

`dsh-ar-chaser` 把「该催谁」变成一张每天更新的清单，把「怎么催」变成三段可以直接复制的话术。你不需要换财务系统，只要把应收明细导进来。

## 核心能力

| 能力 | 说明 |
| --- | --- |
| 应收导入 | 支持 CSV 文件、纯文本手工录入、JSON 数组；金额支持 `3.2万`、`￥1,200.50` 等写法 |
| 账龄分级 | 0–30 天绿灯礼貌提醒、31–60 天黄灯正式催告、61–90 天橙灯升级并提示暂停供货、90 天以上红灯提示法律途径 |
| 到期前提醒 | 到期前 3 天自动进入提醒窗口，生成预付提醒话术 |
| 三渠道话术 | 每笔应收同时生成微信、短信、邮件三种版本，按分级和客户历史付款行为调整语气 |
| 客户付款画像 | 根据已登记的回款记录计算「历史较准时 / 有拖延 / 偏慢」，话术随之变化 |
| 每日清单 | `/ar-chase` 生成「今天该催谁」，同时写入 `daily/YYYY-MM-DD.md`；DSH 运行期间每小时检查一次，每天 9 点后自动补写当日清单 |
| 回款登记 | `/ar-paid` 记录实际回款日，修正客户历史行为 |

**不做的事**：不替客户做付款决定，不自动发消息，不接财务系统，不做法律判断。是否催、是否停供、是否起诉，由你结合合同和实际关系决定。

## 安装

```bash
dsh plugin --profile web add dsh-ar-chaser
```

插件自带 `cordis.patch.yml`，安装后自动成为 profile 的一层：

```yaml
- insert:
    - id: dsh-ar-chaser
      name: dsh-ar-chaser
```

## 使用

### 1. 导入应收

CSV 文件：

```csv
客户,金额,到期日,单据号,联系人,备注
华东建材,32000,2026-10-23,AR-001,张总,10 月货款
新光装饰,12000,2026-12-20,AR-002,李经理,11 月货款
```

```bash
/ar-import D:\账目\应收.csv
```

手工录入：

```bash
/ar-import 华东建材|32000|2026-10-23|AR-001|张总|10 月货款
```

也可以一次粘贴多行：

```bash
/ar-import 华东建材|32000|2026-10-23|AR-001|张总
新光装饰|12000|2026-12-20|AR-002|李经理
```

### 2. 看今天该催谁

```bash
/ar-chase
/ar-chase wechat
/ar-chase 华东建材
```

输出示例：

```text
今天该催谁 · 2026-12-07
逾期 2 笔，合计 4.4万元；3 天内到期 1 笔，合计 1.2万元。
分级：🔴1 笔  🟡1 笔

🟠 逾期 61–90 天
   华东建材 · AR-001 · 3.2万元 · 历史有拖延
   微信：张总，AR-001 的 3.2万元 货款已逾期 75 天。按约定我们需要暂停后续供货，请您今天确认付款计划。
   短信：【催款】张总，AR-001 3.2万元已逾期75天。后续供货将暂停，请今日确认付款时间。
   邮件主题：【对账提醒】AR-001 已逾期 75 天（32,000 元）
   邮件正文：……
```

### 3. 登记回款

```bash
/ar-paid AR-001 2026-11-30
```

### 4. 查看清单

```bash
/ar-list
/ar-list paid
```

## 命令与工具

### 命令（Host 侧）

| 命令 | 作用 |
| --- | --- |
| `/ar-import <CSV路径或手工文本>` | 导入应收明细 |
| `/ar-chase [wechat\|sms\|email\|all] [客户]` | 生成今日催款清单与话术 |
| `/ar-list [open\|paid\|all]` | 查看应收清单 |
| `/ar-paid <单号> [回款日期]` | 登记回款 |

### 模型工具

| 工具 | 作用 |
| --- | --- |
| `ar_import_receivables` | 导入应收 |
| `ar_chase_today` | 生成今日清单与三渠道话术 |
| `ar_mark_paid` | 登记回款 |
| `ar_list_receivables` | 列出应收 |

## 数据与隐私

- 数据保存在 `$DSH_HOME/plugin-data/dsh-ar-chaser/receivables.json`；未设置 `DSH_HOME` 时使用 `~/.dsh/plugin-data/dsh-ar-chaser/`。
- 每日清单保存在同目录 `daily/YYYY-MM-DD.md`。
- 全部为本地文件读写，无网络请求，不上传客户、金额、联系方式。
- 可通过插件配置 `dataDir` 改到其他目录：

```yaml
- id: dsh-ar-chaser
  config:
    dataDir: '~/Documents/应收数据'
    defaultChannel: all
    remindHour: 9
```

## 话术与边界

- 话术是模板 + 账龄 + 客户历史付款行为的组合，不是法律函件。
- 橙灯提示「暂停后续供货」、红灯提示「按合同启动法律程序」，都只是提醒你考虑这些选项，插件不会替你执行，也不判断合同是否支持。
- 金额、到期日、客户名称以你导入的数据为准；插件不做对账，也不验证单据真伪。
- 涉及停供、诉讼、债务重组等决定，请让财务或法务确认。

## Listing 文案

### 中文

**产品名**：dsh-ar-chaser

**一句话**：导入应收明细，按账龄生成每日催款清单和微信/短信/邮件催收话术，管好应收账款与回款。

**分类**：finance

**适合谁**：有 5–50 个固定客户、靠老板或会计手工催款的小生意。

### English

**Name**: dsh-ar-chaser

**One-liner**: Import your receivables and get a daily “who to chase today” list with ready-to-send WeChat, SMS and email copy. Aging buckets, customer payment history and tone are generated automatically — it complements your accounting system instead of replacing it.

**Category**: finance

## 免责声明

本插件提供的是催收提醒与话术参考，不构成法律、财务或信用意见。是否催收、是否暂停供货、是否采取法律途径，最终由企业主/财务/法务确认。客户付款行为画像仅基于你登记的回款记录，不代表对客户信用的完整评价。

## License

MIT
