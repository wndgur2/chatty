import { Controller, Get } from '@nestjs/common';
import { ModelCatalogService } from '../services/model-catalog.service';

@Controller('api/models')
export class ModelsController {
  constructor(private readonly modelCatalog: ModelCatalogService) {}

  /** Chat models a buddy can use, and the server default. */
  @Get()
  list() {
    return this.modelCatalog.list();
  }
}
