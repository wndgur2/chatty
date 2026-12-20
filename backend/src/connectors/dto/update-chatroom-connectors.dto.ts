import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';

export class ChatroomConnectorSettingDto {
  @IsString()
  @Matches(/^[a-z0-9_]{1,64}$/)
  connectorId!: string;

  @IsOptional()
  @IsBoolean()
  allowWrite?: boolean;
}

export class UpdateChatroomConnectorsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ChatroomConnectorSettingDto)
  connectors!: ChatroomConnectorSettingDto[];
}
