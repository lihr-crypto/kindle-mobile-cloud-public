import { env } from 'cloudflare:workers';
import { createApi, parseDefaultLocation } from '../../../lib/cloud-api.js';
import { framePng } from '../../../lib/frame-png';
export const dynamic = 'force-dynamic';
const handle=createApi({
  db:env.DB,
  defaultLocation:parseDefaultLocation((env as { DEFAULT_LOCATION?: string }).DEFAULT_LOCATION),
  frameRenderer:(page,snapshot,origin)=>framePng(page,snapshot,origin,env.ASSETS),
});
export const GET=(request:Request)=>handle(request);
export const POST=(request:Request)=>handle(request);
export const PATCH=(request:Request)=>handle(request);
export const DELETE=(request:Request)=>handle(request);
