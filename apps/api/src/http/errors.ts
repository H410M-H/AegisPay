import type { FastifyError, FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { AppError, errorBody } from '../lib/errors.js';

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof AppError) {
      if (err.status >= 500) req.log.error({ err }, 'request failed');
      return reply.status(err.status).send(errorBody(err, req.id));
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const param = first?.instancePath?.replace(/^\//, '').replaceAll('/', '.') || undefined;
      const appErr = new AppError(
        'invalid_request',
        'parameter_invalid',
        first?.message ?? 'Invalid request.',
        {
          ...(param ? { param } : {}),
        },
      );
      return reply.status(400).send(errorBody(appErr, req.id));
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      const code =
        err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE'
          ? 'unsupported_media_type'
          : 'invalid_request';
      const appErr = new AppError('invalid_request', code, err.message, { status: err.statusCode });
      return reply.status(err.statusCode).send(errorBody(appErr, req.id));
    }
    req.log.error({ err }, 'unhandled error');
    const appErr = new AppError('api_error', 'internal_error', 'An unexpected error occurred.');
    return reply.status(500).send(errorBody(appErr, req.id));
  });

  app.setNotFoundHandler((req, reply) => {
    const appErr = new AppError(
      'not_found',
      'route_not_found',
      `No route for ${req.method} ${req.url}.`,
    );
    return reply.status(404).send(errorBody(appErr, req.id));
  });
}
