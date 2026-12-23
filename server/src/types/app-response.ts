import type { Response } from 'express';
// BigInt columns must serialise on every response path.
import '../utils/bigint-json.js';


export interface ApiResponse<T = null> {
  success: boolean;
  message: string;
  data: T | null;
}

export class AppResponse {

  private static send<T>(
    res: Response,
    statusCode: number,
    message: string,
    data?: T,
  ): void {
    const body: ApiResponse<T> = {
      success: statusCode < 400,
      message,
      data: data ?? null,
    };
    res.status(statusCode).json(body);
  }

  static ok<T = null>(res: Response, message = 'OK', data?: T): void {
    AppResponse.send(res, 200, message, data);
  }

  static created<T = null>(res: Response, message = 'Created', data?: T): void {
    AppResponse.send(res, 201, message, data);
  }

  static accepted<T = null>(res: Response, message = 'Accepted', data?: T): void {
    AppResponse.send(res, 202, message, data);
  }

  static noContent(res: Response, message = 'No content'): void {
    AppResponse.send(res, 200, message);
  }
}
