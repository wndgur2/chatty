import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class StartOAuthDto {
  /** Values asked before sign-in, such as a Shopify store. */
  @IsOptional()
  @IsObject()
  fields?: Record<string, unknown>;
}

export class OAuthFragmentDto {
  @IsString()
  @MaxLength(4096)
  state!: string;

  @IsString()
  @MaxLength(512)
  token!: string;
}
