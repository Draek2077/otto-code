// Metro resolves the bundled font to an asset ID. Web tests load its URL.
declare module "*.ttf" {
  const source: number | string;
  export default source;
}
