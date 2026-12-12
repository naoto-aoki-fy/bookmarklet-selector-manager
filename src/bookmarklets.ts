export interface BookmarkletInput {
  title: string;
  match_js: string;
  code_js: string;
}

export interface Bookmarklet extends BookmarkletInput {
  id: number;
  position: number;
}
