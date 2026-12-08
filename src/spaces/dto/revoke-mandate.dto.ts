import {IsUUID} from 'class-validator';

export class RevokeMandateDto {
  @IsUUID()
  helperId: string;
}
