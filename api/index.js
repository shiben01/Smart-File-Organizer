import { handleApiRequest } from '../src/server.js';

/**
 * Vercel Serverless Function entrypoint for all /api/* requests.
 * Static assets in /public are served directly by Vercel's CDN.
 */
export default async function handler(req, res) {
  return handleApiRequest(req, res);
}
