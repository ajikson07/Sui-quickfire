import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { createAuthRouter } from './server/auth.ts';
import { getDb } from './server/db.ts';
import { createGamesRouter } from './server/games.ts';
import { createSuiRouter, type SuiRouterOptions } from './server/sui.ts';
import { createZkLoginRouter, type ZkLoginRouterOptions } from './server/zklogin.ts';

export async function createApp(options?: {
  enableVite?: boolean;
  zkLoginOptions?: ZkLoginRouterOptions;
  suiOptions?: SuiRouterOptions;
}): Promise<Express> {
  getDb();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '512kb' }));
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ error: 'Request payload is too large.' });
        return;
      }
      if (err instanceof SyntaxError && err.status === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      next(err);
    },
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'sui-quickfire' });
  });

  app.use(createAuthRouter());
  app.use(createGamesRouter());
  app.use(
    createZkLoginRouter({
      ...options?.zkLoginOptions,
      sponsorOptions:
        options?.zkLoginOptions?.sponsorOptions ?? options?.suiOptions?.sponsorOptions,
    }),
  );
  app.use(createSuiRouter(options?.suiOptions));

  // Never fall through unmatched /api or /auth endpoints to SPA HTML
  app.use(['/api', '/auth'], (_req, res) => {
    res.status(404).json({ error: 'Endpoint not found.' });
  });

  const shouldMountVite =
    options?.enableVite ?? process.env.NODE_ENV !== 'production';

  if (shouldMountVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('*', (_req, res) => {
        res
          .status(503)
          .send(
            'SUI QUICKFIRE production bundle missing. Run "npm run build" before starting in production mode.',
          );
      });
    }
  }

  app.use(
    (
      err: Error & { status?: number; statusCode?: number },
      req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const status =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600
          ? err.status
          : typeof err?.statusCode === 'number' &&
              err.statusCode >= 400 &&
              err.statusCode < 600
            ? err.statusCode
            : 500;
      console.error('[Server] Unhandled request error:', err?.message || err);
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/auth/') ||
        req.accepts('json') === 'json'
      ) {
        res.status(status).json({
          error:
            status >= 500
              ? 'An unexpected server error occurred. Please try again.'
              : err?.message || 'Request failed.',
        });
        return;
      }
      res
        .status(status)
        .type('text/plain')
        .send(status >= 500 ? 'Internal Server Error' : 'Request failed');
    },
  );

  return app;
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

async function startServer(): Promise<void> {
  const port = Number(process.env.PORT || 3000);
  const app = await createApp();
  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`SUI QUICKFIRE server listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    httpServer.close(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (isEntrypoint && process.env.SKIP_SERVER_LISTEN !== 'true') {
  void startServer();
}
