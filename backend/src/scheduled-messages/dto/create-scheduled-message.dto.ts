import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { SCHEDULE_REPEATS } from '../services/schedule-time';

export class CreateScheduledMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content!: string;

  /** ISO 8601 time to send. */
  @IsDateString()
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
