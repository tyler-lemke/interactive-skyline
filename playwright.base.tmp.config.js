// temporary: the drive specs against an already served build (the base, on 4953); deleted after use
import cfg from './playwright.config.js';
export default { ...cfg, webServer: undefined, use: { ...cfg.use, baseURL: process.env.BASE_URL || 'http://127.0.0.1:4953' } };
