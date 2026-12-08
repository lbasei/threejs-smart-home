
const { defineConfig } = require('@vue/cli-service')
const path = require('path')
const name = '3D 智慧家居数字孪生' // 网页标题
function resolve(dir) {
  return path.join(__dirname, dir)
}
module.exports = defineConfig({
  publicPath: './',
  productionSourceMap: false,
  transpileDependencies: true,
  chainWebpack: (config) => {
    if (config.plugins.has('html')) {
      config.plugin('html').tap((args) => {
        args[0].title = name
        return args
      })
    }
    // 生产打包时仅复制精简运行时资源，排除本地 Blender 源文件与未使用的超大实验模型
    if (config.plugins.has('copy')) {
      config.plugin('copy').tap((args) => {
        if (args[0] && Array.isArray(args[0].patterns) && args[0].patterns[0]) {
          const prevIgnore = (args[0].patterns[0].globOptions && args[0].patterns[0].globOptions.ignore) || []
          args[0].patterns[0].globOptions = {
            ...(args[0].patterns[0].globOptions || {}),
            ignore: [
              ...prevIgnore,
              '**/*.blend',
              '**/*.blend1',
              '**/*.py',
              '**/__pycache__/**',
              '**/fangjian_save_heartbeat.txt',
              '**/mcp_glb_export_test.glb',
              '**/Blender-Furniture.glb',
              '**/Window*.glb',
              '**/fangwu.glb',
              '**/room.glb',
              '**/room2.glb',
              '**/xiaoren.glb',
              '**/室内_backup.glb',
              '**/室内1.glb',
              '**/indoor.glb',
              '**/guizi.glb',
              '**/yigui.glb',
              '**/chuanghu.glb',
              '**/窗户1.glb',
              '**/motorized_curtains.glb',
              '**/vm/**',
              '**/city/**',
              '**/libredwg/**',
              '**/libredwg-wasm/**',
            ],
          }
        }
        return args
      })
    }
  },
  configureWebpack: (config) => {
    config.name = name
    config.resolve = config.resolve || {}
    config.resolve.alias = { ...config.resolve.alias, '@': resolve('src') }
    // libredwg-web 在 Node 环境下会 import('module')，浏览器无此模块，用 fallback 避免 webpack 解析
    config.resolve.fallback = {
      ...config.resolve.fallback,
      module: false,
      fs: false,
      path: false
    }
  },
})