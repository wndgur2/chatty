import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  username!: string;
}

export class GoogleLoginDto {
  /** The ID token Google Sign-In returned in the browser. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  credential!: string;
}
