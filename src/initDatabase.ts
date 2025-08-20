import { Context } from 'koishi'

declare module 'koishi' {
  interface Tables {
    dicecount: Dicecount
  }
}

export type data = [string, { QQID: string, result: Number[], resultTotal: number }][]

// 这里是新增表的接口类型
export interface Dicecount {
  id: number
  qqqun: string
  date: string
  data: data
}


export default function initDatabase(ctx: Context) {
  ctx.model.extend('dicecount', {
    id: 'unsigned',
    qqqun: {
      type: 'string',
      length: 65535,
    },
    date: {
      type: 'string',
      length: 65535,
    },
    data: 'json'
  })
}
