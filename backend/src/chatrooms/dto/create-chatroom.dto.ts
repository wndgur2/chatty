import { IsString, IsNotEmpty } from 'class-validator';
import { BuddyModelSettingsDto } from './buddy-model-settings.dto';

export class CreateChatroomDto extends BuddyModelSettingsDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  basePrompt!: string;
}
