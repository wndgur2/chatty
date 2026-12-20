import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '../../auth/types/auth-principal.type';
import { ownerScopeFromPrincipal } from '../../auth/utils/owner-scope.util';
import { CreateScheduledMessageDto } from '../dto/create-scheduled-message.dto';
import { ScheduledMessagesService } from '../services/scheduled-messages.service';

@Controller('api/chatrooms/:chatroomId/scheduled-messages')
export class ScheduledMessagesController {
  constructor(private readonly scheduled: ScheduledMessagesService) {}

  @Get()
  list(
    @CurrentUser() user: AuthPrincipal,
    @Param('chatroomId', ParseIntPipe) chatroomId: number,
  ) {
    return this.scheduled.list(ownerScopeFromPrincipal(user), chatroomId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthPrincipal,
    @Param('chatroomId', ParseIntPipe) chatroomId: number,
    @Body() dto: CreateScheduledMessageDto,
  ) {
    return this.scheduled.create(
      ownerScopeFromPrincipal(user),
      chatroomId,
      dto,
    );
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthPrincipal,
    @Param('chatroomId', ParseIntPipe) chatroomId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.scheduled.remove(ownerScopeFromPrincipal(user), chatroomId, id);
  }
}
