import { Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  notificationListQuerySchema,
  type NotificationList,
  type NotificationListQuery,
} from '@hiremind/shared';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  RolesGuard,
} from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { NotificationsService } from './notifications.service.js';

// OWNER y RECRUITER (sin @Roles). El guard anti-BOLA valida :orgId; cada usuario solo ve las suyas.
@Controller('v1/orgs/:orgId/notifications')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard, RateLimitGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RateLimit('notificationsRead')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(notificationListQuerySchema)) query: NotificationListQuery,
  ): Promise<NotificationList> {
    return this.notifications.list(auth.userId, query);
  }

  // Antes de ':id/read' para que "read-all" no se tome como id.
  @Post('read-all')
  @HttpCode(200)
  @RateLimit('notificationsWrite')
  readAll(@CurrentAuth() auth: AuthContext): Promise<{ unreadCount: number }> {
    return this.notifications.markAllRead(auth.userId);
  }

  @Post(':id/read')
  @HttpCode(200)
  @RateLimit('notificationsWrite')
  read(
    @CurrentAuth() auth: AuthContext,
    @Param('id', UuidParamPipe) id: string,
  ): Promise<{ unreadCount: number }> {
    return this.notifications.markRead(auth.userId, id);
  }
}
