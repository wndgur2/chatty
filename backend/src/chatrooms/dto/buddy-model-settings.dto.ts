import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  MAX_CREATIVITY,
  MIN_CREATIVITY,
  REPLY_LENGTHS,
} from '../../inference/shared/buddy-settings';

/** Multipart forms send strings: "" clears a setting back to the default. */
const emptyToNull = ({ value }: { value: unknown }) =>
  value === '' || value === 'null' ? null : value;

const toNumberOrNull = ({ value }: { value: unknown }) => {
  if (value === '' || value === 'null' || value === null) return null;
  if (typeof value === 'string') return Number(value);
  return value;
};

/** Model settings shared by create and update. */
export class BuddyModelSettingsDto {
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(255)
  chatModel?: string | null;

  @IsOptional()
  @Transform(toNumberOrNull)
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ allowNaN: false })
  @Min(MIN_CREATIVITY)
  @Max(MAX_CREATIVITY)
  creativity?: number | null;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsIn(REPLY_LENGTHS)
  replyLength?: string | null;
}
