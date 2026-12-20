import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '../../auth/types/auth-principal.type';
import { ownerScopeFromPrincipal } from '../../auth/utils/owner-scope.util';
import { UpdateChatroomConnectorsDto } from '../dto/update-chatroom-connectors.dto';
import { ConnectorsService } from '../services/connectors.service';

@Controller('api/chatrooms/:chatroomId/connectors')
export class ChatroomConnectorsController {
  constructor(private readonly connectorsService: ConnectorsService) {}

  @Get()
  get(
    @CurrentUser() user: AuthPrincipal,
    @Param('chatroomId', ParseIntPipe) chatroomId: number,
  ) {
    return this.connectorsService.getChatroomConnectors(
      ownerScopeFromPrincipal(user),
      chatroomId,
    );
  }

  @Put()
  update(
    @CurrentUser() user: AuthPrincipal,
    @Param('chatroomId', ParseIntPipe) chatroomId: number,
    @Body() dto: UpdateChatroomConnectorsDto,
  ) {
    return this.connectorsService.updateChatroomConnectors(
      ownerScopeFromPrincipal(user),
      chatroomId,
      dto,
    );
  }
}
