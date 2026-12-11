import archiver from 'archiver'
import fs from 'fs-extra'
import path from 'path'
import webpack from 'webpack'
import ProgressBarPlugin from 'progress-bar-webpack-plugin'
import CssMinimizerPlugin from 'css-minimizer-webpack-plugin'
import MiniCssExtractPlugin from 'mini-css-extract-plugin'
import TerserPlugin from 'terser-webpack-plugin'
import { BundleAnalyzerPlugin } from 'webpack-bundle-analyzer'

const outdir = 'build'

const __dirname = path.resolve()
const args = process.argv.slice(2)
const isProduction = !args.includes('--development') // --production and --analyze are both production
const isAnalyzing = args.includes('--analyze')
const isChromiumOnly = args.includes('--chromium-only')

async function deleteOldDir() {
  await fs.rm(outdir, { recursive: true, force: true })
}

async function runWebpack(isWithoutKatex, minimal, callback) {
  const shared = [
    'preact',
    'webextension-polyfill',
    'countries-list',
    'i18next',
    'react-i18next',
    './src/utils',
    './src/_locales/i18n-react',
    // Always share the UI kit so Markdown/KaTeX/highlight land in one JS+CSS
    // pair instead of being copied into every page that renders a chat.
    // The without-katex pass still rewrites markdown.jsx via the replacement
    // plugin below, so this entry stays valid for both builds.
    './src/components',
  ]

  const compiler = webpack({
    entry: {
      'native-chatgpt-early': {
        import: './src/native-chatgpt/early.mjs',
        chunkLoading: false,
      },
      'native-chatgpt-ui': {
        import: './src/native-chatgpt/site-entry.mjs',
        chunkLoading: false,
      },
      'genui-charts': {
        import: './src/components/MarkdownRender/genui-charts-entry.mjs',
        chunkLoading: false,
      },
      PasteReview: {
        import: './src/pages/PasteReview/index.jsx',
        dependOn: 'shared',
      },
      // Lightweight <all_urls> trigger shell (self-contained, zero CSS/UI deps).
      // Heavy page UI (shared.js + content-script-ui.js + shared.css + content-script.css)
      // is injected on demand via background EnsureContentUi only when activated.
      'content-script': {
        import: './src/content-script/shell.mjs',
        chunkLoading: false,
      },
      'content-script-ui': {
        import: './src/content-script/index.jsx',
        dependOn: 'shared',
      },
      // Self-contained origin-scoped proxies (no dependOn: 'shared',
      // chunkLoading: false) so chatgpt.com and grok.com neither double-load
      // shared.js nor collide with content-script.js on self.webpackChunkchatgptbox.
      'chatgpt-proxy': {
        import: './src/content-script/chatgpt-proxy-entry.mjs',
        chunkLoading: false,
      },
      'grok-proxy': {
        import: './src/content-script/grok-proxy-entry.mjs',
        chunkLoading: false,
      },
      background: {
        import: './src/background/index.mjs',
        chunkLoading: false,
      },
      popup: {
        import: './src/popup/index.jsx',
        dependOn: 'shared',
      },
      options: {
        import: './src/options/index.jsx',
        dependOn: 'shared',
      },
      IndependentPanel: {
        import: './src/pages/IndependentPanel/index.jsx',
        dependOn: 'shared',
      },
      ApiServer: {
        import: './src/pages/ApiServer/index.jsx',
        dependOn: 'shared',
      },
      dsh: {
        import: './src/modules/dsh/ui/index.jsx',
        dependOn: 'shared',
      },
      // Self-contained on purpose (no dependOn, chunkLoading: false): it is
      // injected as a lone file into harness-origin tabs by downlink-bridge.mjs.
      'dsh-downlink': {
        import: './src/modules/dsh/content/downlink.mjs',
        chunkLoading: false,
      },
      shared: shared,
    },
    output: {
      filename: '[name].js',
      path: path.resolve(__dirname, outdir),
      publicPath: '',
    },
    mode: isProduction ? 'production' : 'development',
    devtool: isProduction ? false : 'inline-source-map',
    optimization: {
      minimizer: [
        new TerserPlugin({
          terserOptions: {
            output: { ascii_only: true },
          },
        }),
        new CssMinimizerPlugin(),
      ],
      concatenateModules: !isAnalyzing,
    },
    plugins: [
      minimal
        ? new webpack.ProvidePlugin({
            Buffer: ['buffer', 'Buffer'],
          })
        : new webpack.ProvidePlugin({
            process: 'process/browser.js',
            Buffer: ['buffer', 'Buffer'],
          }),
      new ProgressBarPlugin({
        format: '  build [:bar] :percent (:elapsed seconds)',
        clear: false,
      }),
      new MiniCssExtractPlugin({
        filename: '[name].css',
      }),
      new BundleAnalyzerPlugin({
        analyzerMode: isAnalyzing ? 'static' : 'disable',
      }),
      ...(isWithoutKatex
        ? [
            new webpack.NormalModuleReplacementPlugin(/markdown\.jsx/, (result) => {
              if (result.request) {
                result.request = result.request.replace(
                  'markdown.jsx',
                  'markdown-without-katex.jsx',
                )
              }
            }),
          ]
        : []),
    ],
    resolve: {
      extensions: ['.jsx', '.mjs', '.js'],
      alias: {
        // rehype-highlight imports `lowlight`, which must stay on the common
        // language set. Pinning the alias keeps a future lowlight major from
        // silently pulling highlight.js/lib/all into every chat surface.
        lowlight$: path.resolve(__dirname, 'node_modules/lowlight/lib/common.js'),
        ...(minimal
          ? { buffer: path.resolve(__dirname, 'node_modules/buffer') }
          : {
              util: path.resolve(__dirname, 'node_modules/util'),
              buffer: path.resolve(__dirname, 'node_modules/buffer'),
            }),
      },
    },
    module: {
      parser: {
        javascript: {
          exportsPresence: 'error',
        },
      },
      rules: [
        {
          test: /\.m?jsx?$/,
          // executeScript serializes the runtime inspection/integrity functions into the
          // page. Babel helpers live in the extension and cannot follow it.
          // MV3 browsers already support the syntax used by this module.
          exclude: [
            /node_modules/,
            /\/chatgpt-web\/(page-integrity|runtime-inspection)\.mjs$/,
            /\/gemini-web\/dom-driver\.mjs$/,
            /\/protocol-probe\/collect\.mjs$/,
          ],
          resolve: {
            fullySpecified: false,
          },
          use: [
            {
              loader: 'babel-loader',
              options: {
                presets: [
                  '@babel/preset-env',
                  {
                    plugins: ['@babel/plugin-transform-runtime'],
                  },
                ],
                plugins: [
                  [
                    '@babel/plugin-transform-react-jsx',
                    {
                      runtime: 'automatic',
                      importSource: 'preact',
                    },
                  ],
                ],
              },
            },
          ],
        },
        {
          test: /\.css$/,
          resourceQuery: /raw/,
          type: 'asset/source',
        },
        {
          test: /\.css$/,
          resourceQuery: { not: [/raw/] },
          use: [
            MiniCssExtractPlugin.loader,
            {
              loader: 'css-loader',
              options: {
                importLoaders: 1,
              },
            },
            {
              loader: 'postcss-loader',
              options: {
                postcssOptions: {
                  plugins: ['tailwindcss', 'autoprefixer'],
                },
              },
            },
          ],
        },
        {
          test: /\.(woff|ttf)$/,
          type: 'asset/resource',
          generator: {
            emit: false,
          },
        },
        {
          // Content-script CSS is injected into arbitrary pages. Relative
          // `url()` font paths resolve against the page origin, and a single
          // CSS file is reused for Chromium and Firefox, so chrome-extension://
          // URLs cannot be baked in. Inline woff2 once (via shared.css).
          test: /\.woff2$/,
          type: 'asset/inline',
        },
        {
          test: /\.(jpg|png|svg)$/,
          type: 'asset/inline',
        },
      ],
    },
  })
  if (!isProduction) {
    compiler.watch({}, callback)
    return
  }

  // Awaited so a production build finishes (or fails) before the next pass starts.
  try {
    const [err, stats] = await new Promise((resolve) => {
      compiler.run((runErr, runStats) => resolve([runErr, runStats]))
    })
    await callback(err, stats)
  } finally {
    await new Promise((resolve) => compiler.close(resolve))
  }
}

async function zipFolder(dir) {
  const output = fs.createWriteStream(`${dir}.zip`)
  const archive = archiver('zip', {
    zlib: { level: 9 },
  })
  archive.pipe(output)
  archive.directory(dir, false)
  await archive.finalize()
}

const CJK_CMAP_PATTERN =
  /^(?:Adobe-(?:GB1|CNS1|Japan1|Korea1)|Uni(?:GB|CNS|JIS|KS)|GB|CNS|B5|ETen|HKscs|Identity)/

async function copyStaticSupportAssets(targetDir) {
  const lazyLocales = ['de', 'es', 'fr', 'in', 'it', 'ja', 'ko', 'pt', 'ru', 'tr']
  await fs.ensureDir(`${targetDir}/locales`)
  await Promise.all(
    lazyLocales.map((lang) =>
      fs.copy(`src/_locales/${lang}/main.json`, `${targetDir}/locales/${lang}.json`),
    ),
  )

  // Offline pdfjs-dist runtime + trimmed CJK cmaps (loaded lazily only on PDF tabs).
  const pdfTarget = `${targetDir}/pdfjs`
  const cmapTarget = `${pdfTarget}/cmaps`
  await fs.ensureDir(cmapTarget)
  await Promise.all([
    fs.copy('node_modules/pdfjs-dist/build/pdf.min.mjs', `${pdfTarget}/pdf.min.mjs`),
    fs.copy(
      'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
      `${pdfTarget}/pdf.worker.min.mjs`,
    ),
  ])
  const allCmaps = await fs.readdir('node_modules/pdfjs-dist/cmaps')
  const keptCmaps = allCmaps.filter((name) => name.endsWith('.bcmap') && CJK_CMAP_PATTERN.test(name))
  await Promise.all(
    keptCmaps.map((name) =>
      fs.copy(`node_modules/pdfjs-dist/cmaps/${name}`, `${cmapTarget}/${name}`),
    ),
  )
}

async function copyFiles(entryPoints, targetDir) {
  if (!fs.existsSync(targetDir)) await fs.mkdir(targetDir)
  await Promise.all(
    entryPoints.map(async (entryPoint) => {
      await fs.copy(entryPoint.src, `${targetDir}/${entryPoint.dst}`)
    }),
  )
  await copyStaticSupportAssets(targetDir)
}

async function finishOutput(outputDirSuffix) {
  // The without-katex pass may not emit shared.css (no KaTeX font stylesheet
  // in that graph). Manifests and HTML always reference it, so keep a stub.
  if (!(await fs.pathExists('build/shared.css'))) {
    await fs.writeFile('build/shared.css', '/* shared stylesheet placeholder */\n')
  }

  // Extract inlined data:font/woff2 KaTeX @font-face declarations from compiled
  // shared.css into a standalone host-page stylesheet (zero layout CSS, zero
  // /node_modules/ URLs) so Shadow DOM math elements render KaTeX fonts cleanly.
  const sharedCssText = await fs.readFile('build/shared.css', 'utf8').catch(() => '')
  const katexFontBlocks = sharedCssText.match(/@font-face\s*\{[^}]*KaTeX[^}]*\}/g) || []
  await fs.writeFile(
    'build/katex-fonts.css',
    katexFontBlocks.length > 0 ? `${katexFontBlocks.join('\n')}\n` : '/* no katex fonts */\n',
  )

  const commonFiles = [
    { src: 'build/native-chatgpt-early.js', dst: 'native-chatgpt-early.js' },
    { src: 'build/native-chatgpt-ui.js', dst: 'native-chatgpt-ui.js' },
    { src: 'build/native-chatgpt-ui.css', dst: 'native-chatgpt-ui.css' },
    { src: 'build/genui-charts.js', dst: 'genui-charts.js' },
    { src: 'build/PasteReview.js', dst: 'PasteReview.js' },
    { src: 'build/PasteReview.css', dst: 'PasteReview.css' },
    { src: 'src/pages/PasteReview/index.html', dst: 'PasteReview.html' },
    { src: 'LICENSE', dst: 'LICENSE' },
    { src: 'src/logo.png', dst: 'logo.png' },
    { src: 'src/rules.json', dst: 'rules.json' },

    { src: 'build/shared.js', dst: 'shared.js' },
    { src: 'build/shared.css', dst: 'shared.css' },
    { src: 'build/katex-fonts.css', dst: 'katex-fonts.css' },
    { src: 'build/content-script-ui.css', dst: 'content-script.css' }, // shared page chrome

    { src: 'build/content-script.js', dst: 'content-script.js' },
    { src: 'build/content-script-ui.js', dst: 'content-script-ui.js' },
    { src: 'build/chatgpt-proxy.js', dst: 'chatgpt-proxy.js' },
    { src: 'build/grok-proxy.js', dst: 'grok-proxy.js' },

    { src: 'build/background.js', dst: 'background.js' },

    { src: 'build/popup.js', dst: 'popup.js' },
    { src: 'build/popup.css', dst: 'popup.css' },
    { src: 'src/popup/index.html', dst: 'popup.html' },

    { src: 'build/options.js', dst: 'options.js' },
    { src: 'build/options.css', dst: 'options.css' },
    { src: 'src/options/index.html', dst: 'options.html' },

    { src: 'build/IndependentPanel.js', dst: 'IndependentPanel.js' },
    { src: 'build/IndependentPanel.css', dst: 'IndependentPanel.css' },
    { src: 'src/pages/IndependentPanel/index.html', dst: 'IndependentPanel.html' },

    { src: 'build/ApiServer.js', dst: 'ApiServer.js' },
    { src: 'build/ApiServer.css', dst: 'ApiServer.css' },
    { src: 'src/pages/ApiServer/index.html', dst: 'ApiServer.html' },

    { src: 'build/dsh.js', dst: 'dsh.js' },
    { src: 'build/dsh.css', dst: 'tokens.css' },
    { src: 'src/modules/dsh/ui/index.html', dst: 'dsh.html' },

    { src: 'build/dsh-downlink.js', dst: 'dsh-downlink.js' },
  ]

  // chromium
  const chromiumOutputDir = `./${outdir}/chromium${outputDirSuffix}`
  await copyFiles(
    [...commonFiles, { src: 'src/manifest.json', dst: 'manifest.json' }],
    chromiumOutputDir,
  )
  if (isProduction && !isChromiumOnly) await zipFolder(chromiumOutputDir)

  if (isChromiumOnly) return

  // firefox
  const firefoxOutputDir = `./${outdir}/firefox${outputDirSuffix}`
  await copyFiles(
    [...commonFiles, { src: 'src/manifest.v2.json', dst: 'manifest.json' }],
    firefoxOutputDir,
  )
  if (isProduction) await zipFolder(firefoxOutputDir)
}

function generateWebpackCallback(finishOutputFunc) {
  return async function webpackCallback(err, stats) {
    if (err || stats.hasErrors()) {
      console.error(err || stats.toString())
      // A one-shot build must fail the process so CI does not go green on a
      // bundle that never compiled. Watch mode keeps running and retries.
      if (isProduction) throw new Error('webpack compilation failed')
      return
    }
    // console.log(stats.toString())

    await finishOutputFunc()
  }
}

async function build() {
  await deleteOldDir()
  if (isProduction && !isAnalyzing && !isChromiumOnly) {
    await runWebpack(
      true,
      true,
      generateWebpackCallback(() => finishOutput('-without-katex-and-tiktoken')),
    )
  }
  await runWebpack(
    false,
    false,
    generateWebpackCallback(() => finishOutput('')),
  )
}

build().catch((error) => {
  console.error(error?.message || error)
  process.exitCode = 1
})
