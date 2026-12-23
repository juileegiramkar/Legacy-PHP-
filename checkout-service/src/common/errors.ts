import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';

/** An error with the same body as the PHP version: `{ "message": "…" }`. */
export function apiError(status: number, message: string): HttpException {
  return new HttpException({ message }, status);
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    console.error(error);
    response.status(500).json({ message: 'Server Error' });
  }
}
