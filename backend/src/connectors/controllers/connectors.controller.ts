import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '../../auth/types/auth-principal.type';
import { ownerScopeFromPrincipal } from '../../auth/utils/owner-scope.util';
import { ConnectConnectorDto } from '../dto/connect-connector.dto';
import { ConnectorsService } from '../services/connectors.service';

@Controller('api/connectors')
export class ConnectorsController {
  constructor(private readonly connectorsService: ConnectorsService) {}

  @Get()
  list(@CurrentUser() user: AuthPrincipal) {
    return this.connectorsService.list(ownerScopeFromPrincipal(user));
  }

  @Put(':connectorId')
  connect(
    @CurrentUser() user: AuthPrincipal,
    @Param('connectorId') connectorId: string,
    @Body() dto: ConnectConnectorDto,
  ) {
    return this.connectorsService.connect(
      ownerScopeFromPrincipal(user),
      connectorId,
      dto.credentials,
    );
  }

  @Delete(':connectorId')
  disconnect(
    @CurrentUser() user: AuthPrincipal,
    @Param('connectorId') connectorId: string,
  ) {
    return this.connectorsService.disconnect(
      ownerScopeFromPrincipal(user),
      connectorId,
    );
  }
}
