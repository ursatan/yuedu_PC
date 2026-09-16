/** js-beautify 无自带类型 —— 最小声明（仅用 js 格式化） */
declare module 'js-beautify' {
  interface BeautifyOptions {
    indent_size?: number;
    indent_char?: string;
    wrap_line_length?: number;
    preserve_newlines?: boolean;
    end_with_newline?: boolean;
    [k: string]: unknown;
  }
  export function js(source: string, opts?: BeautifyOptions): string;
}
