/** Metro turns a font file import into an asset reference. */
declare module "*.ttf" {
  const asset: number;
  export default asset;
}
