/**
 * 构建：把 src/ 原样发布为 lib/，不引入打包器。
 * 插件只使用 Node 内置模块，DSH loader 直接 import lib/index.js 即可。
 */
import { cp, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
await rm(path.join(root, 'lib'), { recursive: true, force: true })
await mkdir(path.join(root, 'lib'), { recursive: true })
await cp(path.join(root, 'src'), path.join(root, 'lib'), { recursive: true })
console.log('built lib/')
