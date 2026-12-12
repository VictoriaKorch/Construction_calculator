import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Query,
  Body,
  ParseIntPipe,
  UseInterceptors,
  UploadedFiles,
  HttpCode,
  ParseBoolPipe,
  DefaultValuePipe,
  BadRequestException,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiQuery,
} from '@nestjs/swagger';

import { FileFieldsInterceptor } from '@nestjs/platform-express';
import express from 'express';

import { createHash } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';

import { ConstructionService } from './construction.service.js';
import { SessionService } from '../session/session.service.js';

import { ConstructionFiltersDto } from './dto/construction-filters.dto.js';
import { CreateConstructionDto } from './dto/create-construction.dto.js';
import { UpdateConstructionDto } from './dto/update-construction.dto.js';
import { ConstructionResponseDto } from './dto/construction-response.dto.js';
import { ConstructionPaginatedResponseDto } from './dto/construction-paginated-response.dto.js';
import { LikeDto } from './dto/like.dto.js';

import { SessionGuard } from '../auth/guards/session.guard.js';

import 'multer';

@ApiTags('Constructions')
@Controller('construction')
export class ConstructionController {
  constructor(
    private readonly constructionService: ConstructionService,
    private readonly sessionService: SessionService,
  ) {}

  private async getOptionalUserId(
    req: express.Request,
  ): Promise<number | undefined> {
    const sessionId = req.cookies?.sessionId;

    if (sessionId) {
      const userId =
        await this.sessionService.getUserId(
          sessionId,
        );

      return userId ? userId : undefined;
    }

    return undefined;
  }

  // Получение идентификатора сессии ленты

  private getConstructionFeedId(
    req: express.Request,
    res: express.Response,
    userId?: number,
  ): string {
    const sessionId = req.cookies?.sessionId;

    // Авторизованный пользователь

    if (userId !== undefined && sessionId) {
      const sessionHash = createHash('sha256')
        .update(String(sessionId))
        .digest('hex');

      return `auth:${sessionHash}`;
    }

    // Гостевой пользователь

    let guestId =
      req.cookies?.constructionFeedId;

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
      typeof guestId !== 'string' ||
      !uuidPattern.test(guestId)
    ) {
      guestId = uuidv4();
    }

    res.cookie(
      'constructionFeedId',
      guestId,
      {
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        maxAge: 3600000,
      },
    );

    return `guest:${guestId}`;
  }

  @ApiOperation({
    summary:
      'Получение списка опубликованных услуг с фильтрацией и пагинацией',
  })
  @ApiOkResponse({
    type: ConstructionPaginatedResponseDto,
  })
  @Get()
  async getList(
    @Req() req: express.Request,
    @Query() filters: ConstructionFiltersDto,
  ): Promise<ConstructionPaginatedResponseDto> {
    const userId =
      await this.getOptionalUserId(req);

    return this.constructionService
      .getPublishedServices(
        filters,
        userId,
      );
  }

  @ApiOperation({
    summary:
      'Получение карточки из случайной ленты Redis',
  })
  @ApiOkResponse({
    type: ConstructionResponseDto,
  })
  @ApiQuery({
    name: 'id',
    required: false,
    type: String,
  })
  @ApiQuery({
    name: 'next',
    required: false,
    type: Boolean,
  })
  @Get('feed')
  async getFeed(
    @Req() req: express.Request,

    @Res({ passthrough: true })
    res: express.Response,

    @Query('id') id?: string,

    @Query(
      'next',
      new DefaultValuePipe(false),
      ParseBoolPipe,
    )
    next?: boolean,
  ): Promise<ConstructionResponseDto> {
    let parsedId: number | undefined;

    if (id !== undefined) {
      if (!/^\d+$/.test(id)) {
        throw new BadRequestException(
          'Некорректный ID проекта',
        );
      }

      parsedId = Number(id);

      if (
        !Number.isSafeInteger(parsedId) ||
        parsedId < 1 ||
        parsedId > 2147483647
      ) {
        throw new BadRequestException(
          'Некорректный ID проекта',
        );
      }
    }

    const userId =
      await this.getOptionalUserId(req);

    const feedId =
      this.getConstructionFeedId(
        req,
        res,
        userId,
      );

    return this.constructionService.getFeed(
      feedId,
      parsedId,
      next,
      userId,
    );
  }

  @ApiOperation({
    summary:
      'Получение черновика авторизованного пользователя',
  })
  @Get('draft')
  @UseGuards(SessionGuard)
  async getDraft(
    @Req() req: any,
  ): Promise<ConstructionResponseDto | null> {
    const draft =
      await this.constructionService.getDraft(
        req.userId,
      );

    return draft ? draft : null;
  }

  @ApiOperation({
    summary:
      'Добавление новой услуги (черновика) с медиа',
  })
  @Post()
  @UseGuards(SessionGuard)
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'image', maxCount: 1 },
      { name: 'video', maxCount: 1 },
    ]),
  )
  async createService(
    @Body() createDto: CreateConstructionDto,

    @UploadedFiles()
    files: {
      image?: Express.Multer.File[];
      video?: Express.Multer.File[];
    },

    @Req() req: any,
  ): Promise<ConstructionResponseDto> {
    const imageFile = files?.image
      ? files.image[0]
      : undefined;

    const videoFile = files?.video
      ? files.video[0]
      : undefined;

    return this.constructionService.createService(
      createDto,
      imageFile,
      videoFile,
      req.userId,
    );
  }

  @ApiOperation({
    summary: 'Публикация черновика услуги',
  })
  @Put(':id/publish')
  @UseGuards(SessionGuard)
  async publishService(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateDto: UpdateConstructionDto,
    @Req() req: any,
  ): Promise<ConstructionResponseDto> {
    return this.constructionService.publishService(
      id,
      updateDto,
      req.userId,
    );
  }

  @ApiOperation({
    summary: 'Логическое удаление услуги',
  })
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  async deleteService(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
  ): Promise<void> {
    await this.constructionService.softDeleteSql(
      id,
      req.userId,
    );
  }

  @ApiOperation({
    summary: 'Управление лайками (0 или 1)',
  })
  @Post(':id/like')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  async handleLike(
    @Param('id', ParseIntPipe) id: number,
    @Body() likeDto: LikeDto,
    @Req() req: any,
  ): Promise<void> {
    await this.constructionService.handleLike(
      id,
      likeDto.action,
      req.userId,
    );
  }
}