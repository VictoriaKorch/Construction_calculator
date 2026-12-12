import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ConstructionServiceEntity } from './entities/construction-service.entity.js';
import { Like } from './entities/like.entity.js';
import { MinioSimpleService } from './minio.service.js';
import { SessionService } from '../session/session.service.js';

import { CreateConstructionDto } from './dto/create-construction.dto.js';
import { UpdateConstructionDto } from './dto/update-construction.dto.js';
import { ConstructionFiltersDto } from './dto/construction-filters.dto.js';
import { ConstructionResponseDto } from './dto/construction-response.dto.js';
import { ConstructionPaginatedResponseDto } from './dto/construction-paginated-response.dto.js';

@Injectable()
export class ConstructionService {
  private readonly constructionFeedSize = 100;

  constructor(
    @InjectRepository(ConstructionServiceEntity)
    private constructionRepository: Repository<ConstructionServiceEntity>,

    @InjectRepository(Like)
    private likeRepository: Repository<Like>,

    private minioService: MinioSimpleService,

    private sessionService: SessionService,
  ) {}

  async toResponseDto(
    service: ConstructionServiceEntity,
    userId?: number,
  ): Promise<ConstructionResponseDto> {
    let isLiked = 0;
    let isCreator = 0;

    if (userId) {
      const like = await this.likeRepository.findOne({
        where: {
          service: { id: service.id },
          user: { id: userId },
        },
      });

      if (like) {
        isLiked = 1;
      }

      if (service.creator?.id === userId) {
        isCreator = 1;
      }
    }

    const likesCount = await this.likeRepository.count({
      where: {
        service: { id: service.id },
      },
    });

    return {
      id: service.id,
      title: service.title ?? null,
      description: service.description ?? null,
      description_en: service.descriptionEn ?? null,
      price: service.price ?? null,
      area: service.area ?? null,
      imageUrl: service.imageUrl ?? null,
      videoUrl: service.videoUrl ?? null,
      likesCount: likesCount,
      creator_id: service.creator?.id ?? null,
      isCreator: isCreator,
      isLiked: isLiked,
      createdAt: service.createdAt,
      formationDate: service.formationDate ?? null,
    };
  }

  // Получение списка проектов с пагинацией

  async getPublishedServices(
    filters: ConstructionFiltersDto,
    userId?: number,
  ): Promise<ConstructionPaginatedResponseDto> {
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 10;

    const offset = (page - 1) * limit;

    if (
      filters.minPrice !== undefined &&
      filters.maxPrice !== undefined &&
      filters.minPrice > filters.maxPrice
    ) {
      throw new BadRequestException(
        'Минимальная цена больше максимальной',
      );
    }

    const query = this.constructionRepository
      .createQueryBuilder('service')
      .where("service.status = 'published'");

    if (filters.minPrice !== undefined) {
      query.andWhere(
        'service.price >= :minPrice',
        { minPrice: filters.minPrice },
      );
    }

    if (filters.maxPrice !== undefined) {
      query.andWhere(
        'service.price <= :maxPrice',
        { maxPrice: filters.maxPrice },
      );
    }

    // Количество всех подходящих проектов
    // до применения LIMIT и OFFSET

    const total = await query.clone().getCount();

    // Минимальная и максимальная цена
    // для границ ползунков

    const bounds = await this.constructionRepository
      .createQueryBuilder('service')
      .select('MIN(service.price)', 'minPrice')
      .addSelect('MAX(service.price)', 'maxPrice')
      .where("service.status = 'published'")
      .getRawOne();

    // Получаем только карточки текущей страницы

    const services = await query
      .leftJoinAndSelect('service.creator', 'creator')
      .orderBy('service.price', 'ASC')
      .addOrderBy('service.id', 'ASC')
      .limit(limit)
      .offset(offset)
      .getMany();

    const data = await Promise.all(
      services.map(service =>
        this.toResponseDto(service, userId),
      ),
    );

    return {
      total,
      page,
      limit,
      minPrice: Number(bounds?.minPrice ?? 0),
      maxPrice: Number(bounds?.maxPrice ?? 0),
      data,
    };
  }

  // Генерация случайной сотни проектов

  private async generateConstructionFeed(
    feedId: string,
    previousIds: number[] = [],
  ): Promise<number[]> {
    const query = this.constructionRepository
      .createQueryBuilder('service')
      .select('service.id', 'id')
      .where("service.status = 'published'");

    if (previousIds.length > 0) {
      query.andWhere(
        'service.id NOT IN (:...previousIds)',
        { previousIds },
      );
    }

    let rows = await query
      .orderBy('RANDOM()')
      .limit(this.constructionFeedSize)
      .getRawMany<{ id: number }>();

    // Если опубликованных проектов недостаточно
    // для полностью нового набора, разрешаем
    // использовать проекты предыдущего набора.

    if (
      rows.length < this.constructionFeedSize &&
      previousIds.length > 0
    ) {
      rows = await this.constructionRepository
        .createQueryBuilder('service')
        .select('service.id', 'id')
        .where("service.status = 'published'")
        .orderBy('RANDOM()')
        .limit(this.constructionFeedSize)
        .getRawMany<{ id: number }>();
    }

    const ids = rows.map(row => Number(row.id));

    if (ids.length === 0) {
      throw new NotFoundException(
        'Нет опубликованных строительных проектов',
      );
    }

    await this.sessionService.saveConstructionFeed(
      feedId,
      ids,
    );

    return ids;
  }

  // Получение конкретного опубликованного проекта

  private async findPublishedConstruction(
    id: number,
  ): Promise<ConstructionServiceEntity | null> {
    return this.constructionRepository.findOne({
      where: {
        id,
        status: 'published',
      },
      relations: {
        creator: true,
      },
    });
  }

  // Получение карточки из ленты Redis

  async getFeed(
    feedId: string,
    id?: number,
    next: boolean = false,
    userId?: number,
  ): Promise<ConstructionResponseDto> {
    let { ids, position } =
      await this.sessionService.getConstructionFeed(
        feedId,
      );

    // При первой загрузке приложения
    // формируем набор карточек.

    if (ids.length === 0) {
      ids = await this.generateConstructionFeed(feedId);
      position = 1;
    }

    // Переход на конкретную карточку из плитки.
    // Позицию случайной ленты при этом не меняем.

    if (id !== undefined && !next) {
      const service =
        await this.findPublishedConstruction(id);

      if (!service) {
        throw new NotFoundException();
      }

      return this.toResponseDto(service, userId);
    }

    if (
      next &&
      id !== undefined &&
      ids[position - 1] === id
    ) {
      position += 1;
    }

    // После просмотра последней карточки
    // создаем следующие 100 проектов.

    if (position > ids.length) {
      ids = await this.generateConstructionFeed(
        feedId,
        ids,
      );

      position = 1;
    }

    // Если проект был логически удален после
    // генерации ленты, пропускаем его.

    for (
      let index = position - 1;
      index < ids.length;
      index++
    ) {
      const service =
        await this.findPublishedConstruction(
          ids[index],
        );

      if (service) {
        await this.sessionService
          .setConstructionFeedPosition(
            feedId,
            index + 1,
          );

        return this.toResponseDto(service, userId);
      }
    }

    // Если подходящих проектов в остатке
    // текущего набора не оказалось.

    ids = await this.generateConstructionFeed(
      feedId,
      ids,
    );

    for (let index = 0; index < ids.length; index++) {
      const service =
        await this.findPublishedConstruction(
          ids[index],
        );

      if (service) {
        await this.sessionService
          .setConstructionFeedPosition(
            feedId,
            index + 1,
          );

        return this.toResponseDto(service, userId);
      }
    }

    throw new NotFoundException();
  }

  // Существующий метод получения черновика

  async getDraft(
    userId: number,
  ): Promise<ConstructionResponseDto | null> {
    const draft =
      await this.constructionRepository.findOne({
        where: {
          creator: { id: userId },
          status: 'draft',
        },
        relations: {
          creator: true,
        },
      });

    if (!draft) {
      return null;
    }

    return this.toResponseDto(draft, userId);
  }

  // Существующий метод создания проекта

  async createService(
    createDto: CreateConstructionDto,
    imageFile?: Express.Multer.File,
    videoFile?: Express.Multer.File,
    userId?: number,
  ): Promise<ConstructionResponseDto> {
    if (!imageFile || !videoFile) {
      throw new BadRequestException();
    }

    const newService =
      this.constructionRepository.create({
        title: createDto.title,
        status: 'draft',
        creator: { id: userId },
      });

    let savedService =
      await this.constructionRepository.save(
        newService,
      );

    const imageUrl =
      await this.minioService.uploadMedia(
        imageFile.buffer,
        imageFile.originalname,
        savedService.id,
        'image',
      );

    const videoUrl =
      await this.minioService.uploadMedia(
        videoFile.buffer,
        videoFile.originalname,
        savedService.id,
        'video',
      );

    savedService.imageUrl = imageUrl;
    savedService.videoUrl = videoUrl;

    savedService =
      await this.constructionRepository.save(
        savedService,
      );

    const completeService =
      await this.constructionRepository.findOne({
        where: {
          id: savedService.id,
        },
        relations: {
          creator: true,
        },
      });

    return this.toResponseDto(
      completeService!,
      userId,
    );
  }

  // Существующий метод публикации

  async publishService(
    id: number,
    updateDto: UpdateConstructionDto,
    userId: number,
  ): Promise<ConstructionResponseDto> {
    const service =
      await this.constructionRepository.findOne({
        where: { id },
        relations: {
          creator: true,
        },
      });

    if (!service) {
      throw new NotFoundException();
    }

    if (service.creator?.id !== userId) {
      throw new ForbiddenException();
    }

    if (updateDto.description !== undefined) {
      service.description = updateDto.description;
    }

    if (updateDto.description_en !== undefined) {
      service.descriptionEn =
        updateDto.description_en;
    }

    if (updateDto.price !== undefined) {
      service.price = updateDto.price;
    }

    if (updateDto.area !== undefined) {
      service.area = updateDto.area;
    }

    service.status = 'published';
    service.formationDate = new Date();

    const updatedService =
      await this.constructionRepository.save(
        service,
      );

    return this.toResponseDto(
      updatedService,
      userId,
    );
  }

  // Существующий метод логического удаления

  async softDeleteSql(
    id: number,
    userId: number,
  ): Promise<void> {
    const service =
      await this.constructionRepository.findOne({
        where: { id },
        relations: {
          creator: true,
        },
      });

    if (!service) {
      throw new NotFoundException();
    }

    if (service.creator?.id !== userId) {
      throw new ForbiddenException();
    }

    await this.constructionRepository
      .createQueryBuilder()
      .update(ConstructionServiceEntity)
      .set({ status: 'deleted' })
      .where('item_id = :id', { id })
      .execute();
  }

  // Существующий метод постановки лайков

  async handleLike(
    id: number,
    action: number,
    userId: number,
  ): Promise<void> {
    const service =
      await this.constructionRepository.findOne({
        where: { id },
      });

    if (!service) {
      throw new NotFoundException();
    }

    const existingLike =
      await this.likeRepository.findOne({
        where: {
          service: { id },
          user: { id: userId },
        },
      });

    if (action === 1) {
      if (!existingLike) {
        const newLike =
          this.likeRepository.create({
            service: { id },
            user: { id: userId },
          });

        await this.likeRepository.save(newLike);
      }
    } else if (action === 0) {
      if (existingLike) {
        await this.likeRepository.remove(
          existingLike,
        );
      }
    } else {
      throw new BadRequestException();
    }
  }
}