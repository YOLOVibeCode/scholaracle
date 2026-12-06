export { SHORT_LINKS_COLLECTION, ShortLinkRepository } from './ShortLinkRepository';
export {
  ShortLinkService,
  shortLinkWebOrigin,
  type ICreateShortLinkInput,
  type ICreatedShortLink,
  type IShortLinkServiceDeps,
} from './ShortLinkService';
export { generateShortLinkCode } from './shortLinkCode';
export type {
  INewShortLink,
  IShortLink,
  IShortLinkReader,
  IShortLinkRepository,
  IShortLinkWriter,
} from './IShortLinkStore';
