// @vitest-environment node
import { describe,it,expect,vi } from 'vitest';
import { macFileClipboard } from '../mac-file-clipboard';

describe('Finder file pasteboard contract (injected AppKit adapter)',()=>{
  it('treats external file URLs as copy, even if an external source claims cut',async()=>{
    const data={paths:['/Users/Test/报表 01.txt','/tmp/a\nb'],mode:'cut',sequence:4};
    expect(await macFileClipboard(async()=>data).read()).toEqual({...data,mode:'copy'});
  });
  it('retains a Tabula cut only while the paths and sequence match',async()=>{
    const data={paths:['/tmp/a','/tmp/b'],sequence:8};
    const invoke=vi.fn().mockResolvedValue(data);
    const api=macFileClipboard(invoke);
    expect((await api.write(data.paths,'cut')).mode).toBe('cut');
    expect((await api.read()).mode).toBe('cut');
    invoke.mockResolvedValueOnce({...data,paths:[...data.paths].reverse()});
    expect((await api.read()).mode).toBe('copy');
    invoke.mockResolvedValueOnce({...data,sequence:9});
    expect((await api.read()).mode).toBe('copy');
    expect(await api.clear(9)).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(4);
    invoke.mockResolvedValueOnce(false);
    expect(await api.clear(8)).toBe(false);
    expect(invoke).toHaveBeenLastCalledWith({action:'clear',sequence:8});
    expect((await api.read()).mode).toBe('copy');
  });
  it('does not clear a copied selection',async()=>{
    const invoke=vi.fn().mockResolvedValue({paths:['/tmp/1'],sequence:11});
    const api=macFileClipboard(invoke);
    await api.write(['/tmp/1'],'copy');
    expect(await api.clear(11)).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it.each(['relative','https://example.org','/tmp/a\0b'])('rejects invalid file path %s',async path=>{
    const invoke=vi.fn().mockResolvedValue({paths:[path],sequence:3});
    const api=macFileClipboard(invoke);
    await expect(api.write([path],'copy')).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
    await expect(api.read()).rejects.toThrow();
  });
});
