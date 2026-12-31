import { uiText } from '@tabula/core/locale';
import { spawn } from 'node:child_process';
import { posix } from 'node:path';
import type { NativeFileClipboard } from '@tabula/bridge';

// osascript takes only the static program. All user data is UTF-8 JSON on stdin.
export const appKitProgram = String.raw`
ObjC.import('AppKit');
function run() {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const req = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data,$.NSUTF8StringEncoding)));
  if (req.action === 'alias') {
    const source = $.NSURL.fileURLWithPath(req.source);
    const destination = $.NSURL.fileURLWithPath(req.destination);
    const error = Ref();
    const bookmark = source.bookmarkDataWithOptionsIncludingResourceValuesForKeysRelativeToURLError(
      $.NSURLBookmarkCreationSuitableForBookmarkFile, null, null, error);
    if (!bookmark || !$.NSURL.writeBookmarkDataToURLOptionsError(bookmark,destination,0,error))
      throw Error('无法创建替身');
    return 'true';
  }
  const board = $.NSPasteboard.generalPasteboard;
  if (req.action === 'write') {
    const files = $.NSMutableArray.array;
    req.paths.forEach(function(path){ files.addObject($.NSURL.fileURLWithPath(path)); });
    board.clearContents;
    if (!board.writeObjects(files)) throw Error('无法写入文件剪贴板');
    return JSON.stringify({paths:req.paths, sequence:board.changeCount});
  }
  const sequence = board.changeCount;
  if (req.action === 'clear') {
    if (sequence !== req.sequence) return 'false';
    board.clearContents;
    return 'true';
  }
  const paths = [];
  const items = board.pasteboardItems;
  for (let i=0;items && i<items.count;i++) {
    const text = items.objectAtIndex(i).stringForType('public.file-url');
    if (!text || !ObjC.unwrap(text)) continue;
    const url = $.NSURL.URLWithString(text);
    if (url.isFileURL) paths.push(ObjC.unwrap(url.path));
  }
  if (sequence !== board.changeCount) throw Error('剪贴板已变化，请重新粘贴');
  return JSON.stringify({paths:paths,sequence:sequence});
}
`;

type Request = {action:'read'} | {action:'write';paths:string[]} | {action:'clear';sequence:number} | {action:'alias';source:string;destination:string};
export function runAppKit(request:Request):Promise<unknown> {
  if (process.platform!=='darwin') throw Error(uiText('仅 macOS 支持该操作'));
  return new Promise((resolve,reject)=>{
    const child=spawn('/usr/bin/osascript',['-l','JavaScript','-e',appKitProgram],{stdio:['pipe','pipe','pipe']});
    let output='',error='';
    const timeout=setTimeout(()=>{child.kill();reject(Error(uiText('访问 macOS 文件服务超时')));},15000);
    child.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk;});
    child.stderr.setEncoding('utf8').on('data',chunk=>{error+=chunk;});
    child.once('error',err=>{clearTimeout(timeout);reject(err);});
    child.once('close',code=>{
      clearTimeout(timeout);
      if (code!==0) return reject(Error(error.trim() || uiText('访问 macOS 文件服务失败')));
      try {resolve(JSON.parse(output));} catch {reject(Error(uiText('macOS 文件服务返回无效数据')));}
    });
    child.stdin.on('error',reject);
    child.stdin.end(JSON.stringify(request),'utf8');
  });
}

function validPath(path:unknown):path is string {
  return typeof path==='string' && posix.isAbsolute(path) && !path.includes('\0');
}

/** Finder publishes file URLs for copy. Only this app can mark its own unchanged pasteboard as cut. */
export function macFileClipboard(invoke:typeof runAppKit = runAppKit) {
  let cut:NativeFileClipboard | undefined;
  async function snapshot(request:Request):Promise<NativeFileClipboard> {
    const value=await invoke(request) as Partial<NativeFileClipboard>;
    if (!Array.isArray(value?.paths) || !value.paths.every(validPath) || typeof value.sequence!=='number' || !Number.isSafeInteger(value.sequence))
      throw Error(uiText('无效的文件剪贴板'));
    return {paths:value.paths,sequence:value.sequence,mode:'copy'};
  }
  return {
    async read():Promise<NativeFileClipboard> {
      const result=await snapshot({action:'read'});
      if (cut && result.sequence===cut.sequence && result.paths.length===cut.paths.length &&
          result.paths.every((p,i)=>p===cut?.paths[i])) return {...result,mode:'cut'};
      return result;
    },
    async write(paths:string[],mode:'cut'|'copy'):Promise<NativeFileClipboard> {
      if (!Array.isArray(paths) || !paths.length || !paths.every(validPath) || !['cut','copy'].includes(mode))
        throw Error(uiText('无效的文件剪贴板路径'));
      const result={...await snapshot({action:'write',paths}),mode};
      cut=mode==='cut'?result:undefined;
      return result;
    },
    async clear(sequence:number) {
      if (!cut || sequence!==cut.sequence) return false;
      const cleared=await invoke({action:'clear',sequence})===true;
      if (cut?.sequence===sequence) cut=undefined;
      return cleared;
    },
  };
}
