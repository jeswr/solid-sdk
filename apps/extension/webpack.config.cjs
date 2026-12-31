// AUTHORED-BY Codex GPT-6
const path = require('node:path');
const CopyPlugin = require('copy-webpack-plugin');
const agentBuild = require('./scripts/agent-build.cjs');

// MV3 bundle: one entry per context. ts-loader compiles with tsconfig.build.json (which
// flips off the typecheck-only `noEmit`). The popup is loaded as an ES module
// (<script type="module">); the others are classic content/worker scripts.
// `--env agent` adds "Share this sign-in with my agent" and writes to dist-agent/ instead. It
// needs permissions that the stores' build doesn't ask for (docs/manifest-permissions.md).
module.exports = ({ agent = false } = {}) => ({
  mode: 'production',
  devtool: 'source-map',
  // Extension bundles load from disk, not the network; the web-oriented 244 KiB hint does not
  // apply. Keep a ceiling so an accidental heavy dependency still warns. The worker is the
  // largest: it carries the Suite's own bookmark, recipe and calendar writers.
  performance: { maxAssetSize: 960 * 1024, maxEntrypointSize: 960 * 1024 },
  entry: {
    'background/service-worker': [
      './src/background/service-worker.ts',
      ...(agent ? ['./src/background/agent-sign-in.ts'] : []),
    ],
    'popup/popup': ['./src/popup/popup.ts', ...(agent ? ['./src/popup/agent-sign-in.ts'] : [])],
    'sidepanel/sidepanel': './src/sidepanel/sidepanel.ts',
    'content/content-script': './src/content/content-script.ts',
    'content/formfill': './src/content/formfill-page.ts',
    'inject/fetch-patch': './src/inject/fetch-patch.ts',
    'inject/inject': './src/inject/inject.ts',
    'consent/consent': './src/consent/consent.ts',
    'login/confirm': './src/login/confirm.ts',
    'login/sign-in': './src/login/sign-in.ts',
    'formfill/preview': './src/formfill/preview.ts',
    'options/options': './src/options/options.ts',
    'save/save': './src/save/save.ts',
  },
  output: {
    path: path.resolve(__dirname, agent ? 'dist-agent' : 'dist'),
    filename: '[name].js',
    // An MV3 service worker can't load a chunk later, so dynamic imports are bundled in.
    asyncChunks: false,
    clean: true,
  },
  resolve: {
    extensions: ['.ts', '.js'],
    // How the Suite's calendar modules import their siblings.
    alias: { '@': path.resolve(__dirname, '../suite/src') },
    // The Suite's calendar modules name their TypeScript siblings with a .js extension.
    extensionAlias: { '.js': ['.js', '.ts'] },
  },
  module: {
    rules: [
      // Calendar's palette only needs the stored app colours in the background worker.
      {
        test: /[\\/]suite-ui[\\/]dist[\\/]tokens\.js$/,
        issuer: path.resolve(__dirname, '../suite/src/apps/calendar/state/view.ts'),
        loader: path.resolve(__dirname, 'scripts/calendar-colours.cjs'),
      },
      {
        test: /\.ts$/,
        use: {
          loader: 'ts-loader',
          options: { configFile: 'tsconfig.build.json' },
        },
        exclude: /node_modules/,
      },
    ],
  },
  plugins: [
    new CopyPlugin({
      patterns: [
        { from: 'src/manifest.json', to: 'manifest.json', ...(agent && { transform: agentBuild.manifest }) },
        { from: 'src/shared/suite-tokens.css', to: 'shared/suite-tokens.css' },
        { from: 'src/shared/fonts', to: 'shared/fonts' },
        { from: 'src/shared/account-surface.css', to: 'shared/account-surface.css' },
        { from: 'src/shared/permission-surface.css', to: 'shared/permission-surface.css' },
        { from: 'src/popup/popup.html', to: 'popup/popup.html', ...(agent && { transform: agentBuild.popup }) },
        { from: 'src/popup/popup.css', to: 'popup/popup.css', ...(agent && { transform: agentBuild.styles }) },
        { from: 'src/popup/profiles.css', to: 'popup/profiles.css' },
        { from: 'src/sidepanel/sidepanel.html', to: 'sidepanel/sidepanel.html' },
        { from: 'src/sidepanel/sidepanel.css', to: 'sidepanel/sidepanel.css' },
        { from: 'src/sidepanel/grants.css', to: 'sidepanel/grants.css' },
        { from: 'src/consent/consent.html', to: 'consent/consent.html' },
        { from: 'src/consent/consent.css', to: 'consent/consent.css' },
        { from: 'src/login/confirm.html', to: 'login/confirm.html' },
        { from: 'src/login/sign-in.html', to: 'login/sign-in.html' },
        { from: 'src/login/confirm.css', to: 'login/confirm.css' },
        { from: 'src/formfill/preview.html', to: 'formfill/preview.html' },
        { from: 'src/formfill/preview.css', to: 'formfill/preview.css' },
        { from: 'src/options/options.html', to: 'options/options.html' },
        { from: 'src/options/options.css', to: 'options/options.css' },
        { from: 'src/save/save.html', to: 'save/save.html' },
        { from: 'src/save/save.css', to: 'save/save.css' },
        { from: 'src/icons/*.png', to: 'icons/[name][ext]' },
        // Generated from client-id-template.ts and the manifest's pinned public key.
        { from: 'public/clientid.jsonld', to: 'clientid.jsonld' },
      ],
    }),
  ],
});
