import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join('.') || '_'] ??= issue.message;
    throw new BadRequestException({ message: 'Please check the details you entered', fields });
  }
}
export const zod = <T>(schema: ZodType<T>) => new ZodPipe(schema);
