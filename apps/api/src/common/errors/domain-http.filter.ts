import { ArgumentsHost, Catch, ExceptionFilter, Logger } from "@nestjs/common";
import type { Response } from "express";
import { DomainError } from "./domain.error";

@Catch(DomainError)
export class DomainErrorHttpFilter implements ExceptionFilter<DomainError> {
  private readonly logger = new Logger(DomainErrorHttpFilter.name);

  catch(exception: DomainError, host: ArgumentsHost): void {
    if (host.getType() !== "http") {
      throw exception;
    }

    const res = host.switchToHttp().getResponse<Response>();
    if (exception.httpStatus >= 500) {
      this.logger.error(exception.message, exception.stack);
    }

    res.status(exception.httpStatus).json({
      error: {
        code: exception.code,
        message: exception.message,
        ...(exception.details ? { details: exception.details } : {}),
      },
    });
  }
}
