import {ContactTrustLevel} from '@prisma/client';
import {IsEnum, IsString, Length, Matches, ValidateIf} from 'class-validator';

export class UpdateContactDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Length(1, 255)
  libelle?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(/^\+[1-9]\d{1,14}$/)
  numero?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(ContactTrustLevel)
  niveau_confiance?: ContactTrustLevel;
}
