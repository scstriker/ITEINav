import { handleDemo, type DemoEnv } from './app'
import tokens from '../../itei-design-system/tokens.css'
import page from '../public/index.html'
import script from '../public/demo.js.txt'
import style from '../public/demo.css'

const files: Record<string, [string, string]> = {
  '/': [page, 'text/html; charset=utf-8'],
  '/demo.js': [script, 'text/javascript; charset=utf-8'],
  '/demo.css': [style, 'text/css; charset=utf-8'],
  '/tokens.css': [tokens, 'text/css; charset=utf-8'],
}

export default {
  fetch(request: Request, env: DemoEnv) {
    return handleDemo(request, { ...env, ASSETS: { fetch: async (assetRequest) => {
      const file = files[new URL(assetRequest.url).pathname]
      return file ? new Response(file[0], { headers: { 'content-type': file[1] } }) : new Response(null, { status: 404 })
    } } })
  },
}
