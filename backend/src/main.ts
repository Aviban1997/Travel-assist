import { createApp } from "./create-app";

async function bootstrap() {
  const app = await createApp({ serveFrontend: process.env.NODE_ENV === "production" });
  await app.listen(Number(process.env.PORT ?? 3001));
}

void bootstrap();
