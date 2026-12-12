import { ApiProperty } from '@nestjs/swagger';
import { ConstructionResponseDto } from './construction-response.dto.js';

export class ConstructionPaginatedResponseDto {
  @ApiProperty({
    example: 100001,
    description: 'Количество проектов с учетом фильтрации',
  })
  total: number;

  @ApiProperty({
    example: 1,
    description: 'Текущая страница',
  })
  page: number;

  @ApiProperty({
    example: 10,
    description: 'Количество проектов на странице',
  })
  limit: number;

  @ApiProperty({
    example: 10000,
    description: 'Минимальная цена опубликованных проектов',
  })
  minPrice: number;

  @ApiProperty({
    example: 68000,
    description: 'Максимальная цена опубликованных проектов',
  })
  maxPrice: number;

  @ApiProperty({
    type: [ConstructionResponseDto],
    description: 'Строительные проекты текущей страницы',
  })
  data: ConstructionResponseDto[];
}