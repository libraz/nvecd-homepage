# nvecd Homepage

Homepage for [nvecd](https://nvecd.libraz.net) - built with VitePress.

## Development

```bash
# Install dependencies
yarn install

# Start dev server
yarn dev

# Build for production (runs the fact, SEO and anchor checks)
yarn build

# Preview production build
yarn preview
```

## Deployment

Cloudflare Workers serves `.vitepress/dist` as static assets: the build runs `yarn build` and deploys with `npx wrangler deploy`, configured by `wrangler.jsonc`.

## License

MIT
