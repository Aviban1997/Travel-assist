import { resolve } from "node:path";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { ensurePostgresSchema } from "./database";

export async function createApp(options: { serveFrontend?: boolean } = {}) {
  await ensurePostgresSchema();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix("api");
  app.enableCors({ origin: process.env.FRONTEND_ORIGIN ?? "http://localhost:5173" });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  if (options.serveFrontend) {
    app.useStaticAssets(resolve(process.cwd(), "../frontend/dist"));
  }
  return app;
}
