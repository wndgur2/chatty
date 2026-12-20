import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { SCHEDULE_REPEATS } from '../services/schedule-time';

export class CreateScheduledMessageDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content!: string;

  /** ISO 8601 time to send, with Z or an offset. */
  @IsDateString()
  @Matches(/(Z|[+-]\d{2}:?\d{2})$/, {
    message: 'sendAt must include a time zone offset (e.g. Z).',
  })
  sendAt!: string;

  @IsOptional()
  @IsIn(SCHEDULE_REPEATS)
  repeat?: string;

  /** IANA zone the time was picked in, e.g. Asia/Seoul. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}
