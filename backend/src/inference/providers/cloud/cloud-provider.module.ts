import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CloudChatCompletionAdapter } from './cloud-chat-completion.adapter';
import { CloudModelCatalogService } from './cloud-model-catalog.service';

@Module({
  imports: [ConfigModule],
  providers: [CloudChatCompletionAdapter, CloudModelCatalogService],
  exports: [CloudChatCompletionAdapter, CloudModelCatalogService],
})
export class CloudProviderModule {}
