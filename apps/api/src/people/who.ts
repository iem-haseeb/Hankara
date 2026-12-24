import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';

/** `me` stands for the person asking. */
@Injectable()
export class WhoPipe implements PipeTransform<string, string> {
  transform(v: string) {
    if (v !== 'me' && !z.uuid().safeParse(v).success) throw new BadRequestException('Not a valid person');
    return v;
  }
}
