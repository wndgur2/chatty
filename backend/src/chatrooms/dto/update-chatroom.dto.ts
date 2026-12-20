import { IsString, IsOptional } from 'class-validator';
import { BuddyModelSettingsDto } from './buddy-model-settings.dto';

export class UpdateChatroomDto extends BuddyModelSettingsDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  basePrompt?: string;
}
