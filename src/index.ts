import { Context, Schema, h, Session } from 'koishi'
import { OneBot } from 'koishi-plugin-adapter-onebot';

import initDatabase from './initDatabase'

import type { Dicecount } from './initDatabase'

export const usage = `
## 指令
1. 输入 dicecount.start confirm 开始游戏
2. 输入 dicecount.stop confirm 结束游戏
3. 输入 dicecount.rank [new/bf] 获取游戏记录 new为最新记录，bf为上一次游戏记录
4. 输入 dicecount.help 获取帮助`

export const inject = { optional: ['database'] as const }

export interface Config {
  result: number
  admin_qqs: Record<string, string>
}

export const Config: Schema<Config> = Schema.object({
  result: Schema.number().default(1).min(1).description('可记入次数的骰子数'),
  admin_qqs: Schema.dict(Schema.string()).description('所有命令的权限控制，只有管理员可以执行').default({}),
})

// 存储开始游戏的QQ群和该QQ群的开始当场游戏时间用于区分不同场次
let QQq = new Set()
let CCD = new Map()

// 启用监听器时返回的用于关闭监听器的函数
let Listener

export function apply(ctx: Context, config: Config) {
  initDatabase(ctx)
  // write your plugin here
  ctx.command('dicecount.start <message:text>').action(async ({ session }, message) => {
    //检查机器人权限
    try {
      let bot: OneBot.GroupMemberInfo = await session.onebot.getGroupMemberInfo(session.guildId, session.selfId)
      if (bot.role == 'member') {
        return '错误：本功能需要机器人为群组管理员，请联系群主设置。'
      }
    } catch (error) {
      console.log(error)
      return `错误：检查机器人权限失败，可能是机器人未加入该群或API出现问题。原因：${error}`
    }

    //检查是否为管理员
    if (!config.admin_qqs && !(session.userId in config.admin_qqs)) return '错误：您没有权限使用此命令。'

    if (message !== 'confirm') return '请带入输入confirm来确认命令'
    //检查是否为群聊环境
    if (!session.guildId) return '错误：请在群组内使用命令。'


    // 检查是否已有游戏进行
    QQq.add(session.guildId)

    if (CCD.has(session.guildId)) return '游戏已在进行中，请先结束当前游戏。'

    // 记录开始游戏时间
    CCD.set(session.guildId, formatDate())

    startGame(ctx, config)

    return h('test', {}, '开始游戏\n在结束时使用：dicecount.stop confirm来结束游戏\n', h.at('all'))
  })

  ctx.command('dicecount.stop <message:text>').action(async ({ session }, message) => {
    //检查是否为管理员
    if (!config.admin_qqs && !(session.userId in config.admin_qqs)) return '错误：您没有权限使用此命令。'

    if (message !== 'confirm') return '请带入输入confirm来确认命令'

    if (!QQq.has(session.guildId)) return '该群没有进行中的游戏'
    // 结束游戏
    const game = await endGame(session, ctx, config)
    return h('test', '结束游戏\n可以使用：dicecount.rank[new/bf]查看本次和上一次游戏的排名\n本场的排名为：\n', game)
  })

  ctx.command('dicecount.rank <message:text>').action(async ({ session }, message) => {
    //检查是否为管理员
    if (!config.admin_qqs && !(session.userId in config.admin_qqs)) return '错误：您没有权限使用此命令。'
    const records2 = await ctx.database.select('dicecount').orderBy((row) => row.id, 'desc').execute();
    return await getGameData(ctx, session, message, records2, config)
  })

  ctx.command('dicecount.help').action(async ({ session }) => {
    return `
      使用方法：\n1. 输入 dicecount.start confirm 开始游戏\n2. 输入 dicecount.stop confirm 结束游戏\n3. 输入 dicecount.rank [new/bf] 获取游戏记录 new为最新记录，bf为上一次游戏记录\n4. 输入 dicecount.help 获取帮助`
  })
}


function startGame(ctx: Context, config: Config) {
  Listener = ctx.on('message', async (session) => {
    const qqqun = session.guildId

    if (qqqun === undefined) return

    if (!QQq.has(qqqun)) return

    if (!session.content.match(/<dice result="\d"\/>/g)) return

    const username = session.username || '未知用户'

    // 获取本场游戏的数据库信息如果返回的数组长度为0则说明需要初始化
    const useris = await ctx.database.get('dicecount', {
      date: CCD.get(qqqun),
    })

    // 游戏刚开始
    if (useris.length === 0) {
      // 在第一个信息时初始化数据
      // 骰子点数
      const c = []
      // 将信息中的骰子点数匹配取出并加入数组
      c.push(Number(session.content.match(/result="(\d+)"/)[1]))

      // 构建数据核心数据字段
      const userdata = {
        QQID: session.userId,
        result: c,
        result_total: c.reduce((a: number, b: number) => a + b, 0),
      }

      // 构建存储游戏结果数据的map
      const d = new Map()
      // 将核心数据压入map
      d.set(username, userdata)
      // 构建数据对象
      const data: Dicecount = {
        id: Date.now(),
        qqqun: qqqun,
        date: CCD.get(qqqun),
        data: mapToArray(d)
      }
      // 存入数据库
      await ctx.database.create('dicecount', data)
      return
    }

    // 游戏已经开始了
    const useris0 = useris[0]
    // 将核心map数据转换为map
    const f = new Map(useris0.data)
    // 有用户信息
    if (f.has(username)) {
      // 获取用户数据
      const userdbdata = f.get(username)

      // 判断骰子次数是否到达上限
      if (userdbdata.result.length === config.result) return

      // 从信息中取出骰子点数
      userdbdata.result.push(Number(session.content.match(/result="(\d+)"/)[1]))
      // 更新用户数据
      const userdata = {
        QQID: session.userId,
        result: userdbdata.result,
        resultTotal: Number(userdbdata.result.reduce((a: number, b: number) => a + b, 0))
      }

      // 将用户数据压入map
      f.set(username, userdata)

      // 将map转换为数组
      useris0.data = mapToArray(f)

      // 更新数据库
      await ctx.database.upsert('dicecount', (row) => [useris0])
      return
    }

    // 没有用户信息
    // 初始化骰子列表
    const c = []
    // 将骰子点数压入列表
    c.push(Number(session.content.match(/result="(\d+)"/)[1]))
    // 构建用户数据
    const userdata = {
      QQID: session.userId,
      result: c,
      resultTotal: c.length
    }
    // 将用户数据压入map
    f.set(username, userdata)
    // 将map转换为数组
    useris0.data = mapToArray(f)
    // 更新数据库
    await ctx.database.upsert('dicecount', (row) => [useris0])
  })
}

/**
 * 结束游戏并清理数据库记录
 * @param msg - 会话对象，包含消息相关信息
 * @param ctx - 上下文对象，提供数据库操作等功能
 */
async function endGame(msg: Session, ctx: Context, config: Config) {
  if (QQq.size === 0) Listener()  // 调用监听器函数结束监听
  QQq.delete(msg.guildId)
  CCD.delete(msg.guildId)
  const records = await ctx.database.select('dicecount').orderBy((row) => row.id, 'desc').execute();
  const groupMap: Map<string, Dicecount[]> = new Map();

  // 第一步：为每个群组保留最新的两条记录
  for (const item of records) {
    const key = item['qqqun'];
    if (!groupMap.has(key)) {
      groupMap.set(key, []);
    }

    const currentGroup = groupMap.get(key);
    // 只保留最新的两条记录
    if (currentGroup.length < 2) {
      currentGroup.push(item);
    }
  }

  // 第二步：删除不在保留列表中的记录
  const idsToKeep = new Set<Dicecount['id']>();
  for (const group of groupMap.values()) {
    for (const item of group) {
      idsToKeep.add(item.id);
    }
  }

  // 收集需要删除的记录ID
  const idsToRemove = records
    .filter(item => !idsToKeep.has(item.id))
    .map(item => item.id);

  // 执行批量删除
  if (idsToRemove.length > 0) {
    await ctx.database.remove('dicecount', idsToRemove);
  }

  // 返回最新的游戏数据
  return await getGameData(ctx, msg, "new", records, config);
}


/**
 * 将数据转换为字符串消息
 * @param ctx
 * @param session
 * @param message
 * @param records2
 * @param config
 * @returns
 */
async function getGameData(ctx: Context, session: Session, message: string, records2: Dicecount[], config: Config) {
  const currentQQqun = [];
  // 在数据库返回的数组中查找当前群聊的记录
  // 每个群聊固定保留两条数据多余的会在调用结束游戏指令时被删除
  records2.map((row) => {
    if (row.qqqun === session.guildId) currentQQqun.push(row);
  });
  let data: Dicecount;
  // 判断是本场还是上一场
  if (message === 'new') {
    data = currentQQqun[0]
  }

  if (message === 'bf') {
    data = currentQQqun[1]
  }


  // 创建一个新的 Dicecount 对象，保持原有结构，只对 data 属性进行排序
  const sMap = new Map(data.data);
  const sortedEntries = Array.from(sMap.entries())
    .sort((a, b) => Number(b[1].resultTotal) - Number(a[1].resultTotal));

  // 清空原 Map
  sMap.clear();

  // 将排序后的条目重新插入 Map
  sortedEntries.forEach(([key, value]) => {
    sMap.set(key, value);
  });

  return data ? pmse(data, config) : '没有找到相关数据'
}

// 格式化时间
function formatDate() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');

  return `${year}-${month}-${day}${hours}:${minutes}:${seconds}`;
}

// 将Map对象转换为数组
function mapToArray(map: Map<string, any>) {
  return Array.from(map.entries());
};

function pmse(data: Dicecount, config: Config) {
  return `${Array.from(new Map(data.data)).map(([key, value]) => {
    return value.result.length === config.result ? `${key}(${value.QQID}): 骰子数${value.result.reduce((a: number, b: number) => a + b, 0)}\n` : ''
  }).join('')}`
}
