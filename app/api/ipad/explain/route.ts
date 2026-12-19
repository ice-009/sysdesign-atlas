/* The Mac app's native bridge can only reach /api/ipad/*, so "Explain this"
   is mounted here too. Same handler, same contract as /api/explain. Like the
   other /api/ipad routes this is called same-origin (installed web app) or
   server-to-server (native bridge), so it needs no CORS headers. */
export { POST } from '@/app/api/explain/route';

// Route segment config must be a literal in each route file.
export const maxDuration = 30;
