declare module "qrcode" {
  export function toDataURL(text: string, options?: any): Promise<string>;
  export function toCanvas(canvas: HTMLCanvasElement, text: string, options?: any): Promise<HTMLCanvasElement>;
  export function toString(text: string, options?: any): Promise<string>;
  export function create(text: string, options?: any): any;
}