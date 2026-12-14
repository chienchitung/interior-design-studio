import React, { useRef, useState, useEffect } from 'react';
import { Upload, X, Plus } from 'lucide-react';

interface ImageUploadProps {
  label: string;
  description?: string;
  // Single mode
  file?: File | null;
  onFileChange?: (file: File | null) => void;
  // Multiple mode
  files?: File[];
  onFilesChange?: (files: File[]) => void;
  multiple?: boolean;
  maxFiles?: number;
  compact?: boolean;
}

const ImageUpload: React.FC<ImageUploadProps> = ({
  label,
  description,
  file,
  onFileChange,
  files,
  onFilesChange,
  multiple = false,
  maxFiles = Infinity,
  compact = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  // Single-file preview URL — managed via effect to avoid per-render leaks
  const [singlePreview, setSinglePreview] = useState<string | null>(null);
  // Previews for multiple files to avoid constant URL regeneration
  const [previews, setPreviews] = useState<string[]>([]);

  useEffect(() => {
    if (!multiple && file) {
      const url = URL.createObjectURL(file);
      setSinglePreview(url);
      return () => { URL.revokeObjectURL(url); };
    } else {
      setSinglePreview(null);
    }
  }, [file, multiple]);

  useEffect(() => {
    if (multiple && files) {
      const newPreviews = files.map(f => URL.createObjectURL(f));
      setPreviews(newPreviews);
      return () => {
        newPreviews.forEach(url => URL.revokeObjectURL(url));
      };
    }
  }, [files, multiple]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const validateAndAddFiles = (newFiles: FileList | null) => {
    if (!newFiles) return;

    const validFiles: File[] = [];
    let rejectedType = 0;
    let rejectedSize = 0;
    for (let i = 0; i < newFiles.length; i++) {
      const f = newFiles[i];
      if (f.size > 15 * 1024 * 1024) {
        rejectedSize += 1;
      } else if (f.type === 'image/jpeg' || f.type === 'image/png' || f.type === 'image/webp') {
        validFiles.push(f);
      } else {
        rejectedType += 1;
      }
    }

    const availableSlots = multiple ? Math.max(0, maxFiles - (files?.length || 0)) : 1;
    const rejectedLimit = Math.max(0, validFiles.length - availableSlots);
    const reasons = [
      rejectedType > 0 ? `${rejectedType} 個格式不支援` : '',
      rejectedSize > 0 ? `${rejectedSize} 個超過 15 MB` : '',
      rejectedLimit > 0 || (availableSlots === 0 && validFiles.length > 0) ? `最多可上傳 ${maxFiles} 張` : '',
    ].filter(Boolean);
    setValidationError(reasons.length > 0 ? reasons.join('；') : null);

    if (validFiles.length === 0 || availableSlots <= 0) return;

    if (multiple && onFilesChange && files) {
      onFilesChange([...files, ...validFiles.slice(0, availableSlots)]);
    } else if (onFileChange) {
      onFileChange(validFiles[0]);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    validateAndAddFiles(e.dataTransfer.files);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    validateAndAddFiles(e.target.files);
    // Reset input so same file can be selected again if needed
    if (inputRef.current) inputRef.current.value = '';
  };

  const clearFile = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onFileChange) onFileChange(null);
  };

  const removeFileAtIndex = (e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    if (multiple && onFilesChange && files) {
      const newFiles = [...files];
      newFiles.splice(index, 1);
      onFilesChange(newFiles);
    }
  };

  const hasFiles = multiple ? (files && files.length > 0) : !!file;

  if (compact) {
    return (
      <div className="w-full">
        <div
          className={`relative group rounded-xl transition-all flex items-center gap-2.5 px-3 py-2.5
            ${isDragging ? 'bg-[#96a585]/15 ring-1 ring-[#96a585]/50' : 'bg-white/[0.04] hover:bg-white/[0.07]'}
          `}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <input type="file" ref={inputRef} className="hidden"
            accept="image/png, image/jpeg, image/webp" multiple={multiple} onChange={handleFileSelect} />

          {/* Clickable area (left side) */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
            onClick={() => inputRef.current?.click()}>
            {hasFiles ? (
              <>
                {!multiple && singlePreview && (
                  <img src={singlePreview} alt="" className="w-8 h-8 object-cover rounded-lg flex-shrink-0" />
                )}
                {multiple && files && files.length > 0 && (
                  <div className="flex -space-x-1 flex-shrink-0">
                    {files.slice(0, 3).map((f, i) => (
                      <img key={i} src={previews[i] || ''} alt="" className="w-6 h-6 object-cover rounded-md ring-1 ring-[#151517]" />
                    ))}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-medium text-neutral-200 truncate">{label}</p>
                  <p className="text-[11px] text-[#96a585]">
                    {multiple ? `${files?.length ?? 0} 張` : '已上傳'}
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="w-7 h-7 bg-white/[0.06] rounded-lg flex items-center justify-center flex-shrink-0">
                  <Upload size={13} className="text-neutral-400" />
                </div>
                <div>
                  <p className="text-xs font-medium text-neutral-300">{label}</p>
                  <p className="text-[11px] text-neutral-500">{description || '點擊上傳'}</p>
                </div>
              </>
            )}
          </div>

          {/* Remove button — only shown when file(s) exist */}
          {hasFiles && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (!multiple && onFileChange) onFileChange(null);
                if (multiple && onFilesChange) onFilesChange([]);
              }}
              className="w-5 h-5 flex-shrink-0 flex items-center justify-center rounded-full text-neutral-400 hover:text-red-300 hover:bg-red-500/15 transition-all"
              title="移除"
            >
              <X size={11} />
            </button>
          )}
        </div>
        {validationError && <p role="alert" className="mt-1 text-xs text-[#d9b166]">{validationError}</p>}
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex justify-between items-baseline mb-1.5">
        <label className="text-xs font-medium text-neutral-300">{label}</label>
        {description && <span className="text-[11px] text-neutral-500">{description}</span>}
      </div>

      <div
        className={`relative group rounded-2xl transition-all duration-200 ease-in-out
          ${isDragging ? 'bg-[#96a585]/15 ring-1 ring-[#96a585]/50' : 'bg-white/[0.04] hover:bg-white/[0.07]'}
          ${hasFiles ? 'min-h-28' : 'h-28'}
          cursor-pointer
        `}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
      >
        <input
          type="file"
          ref={inputRef}
          className="hidden"
          accept="image/png, image/jpeg, image/webp"
          multiple={multiple}
          onChange={handleFileSelect}
        />

        {/* SINGLE MODE DISPLAY */}
        {!multiple && singlePreview && (
          <div className="absolute inset-0 p-1.5 w-full h-full">
            <img
              src={singlePreview}
              alt="Preview"
              className="w-full h-full object-cover rounded-xl"
            />
            <div className="absolute inset-1.5 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity rounded-xl flex items-center justify-center">
                <p className="text-[#f4f1ea] text-xs font-medium">點擊重新上傳</p>
            </div>
            <button
              onClick={clearFile}
              className="absolute top-3 right-3 p-1 bg-black/60 hover:bg-red-500/80 rounded-full text-white transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* MULTIPLE MODE DISPLAY */}
        {multiple && files && files.length > 0 && (
          <div className="p-2.5 grid grid-cols-3 gap-2">
            {files.map((f, idx) => (
              <div 
                key={idx} 
                className="relative aspect-square rounded-xl overflow-hidden group/item cursor-default bg-black/30"
                onClick={(e) => e.stopPropagation()}
              >
                 <img 
                    src={previews[idx] || ""} 
                    alt={`Preview ${idx}`}
                    className="w-full h-full object-cover"
                 />
                 <button
                    onClick={(e) => removeFileAtIndex(e, idx)}
                    className="absolute top-1 right-1 p-0.5 bg-black/60 hover:bg-red-500/80 rounded-full text-white transition-colors opacity-0 group-hover/item:opacity-100"
                 >
                    <X size={12} />
                 </button>
              </div>
            ))}
            {/* Add More — hidden when at limit */}
            {files.length < maxFiles && (
              <div
                className="aspect-square rounded-xl bg-white/[0.04] hover:bg-white/[0.09] flex flex-col items-center justify-center text-neutral-400 transition-colors hover:text-neutral-200"
                onClick={(e) => { e.stopPropagation(); inputRef.current?.click(); }}
              >
                <Plus size={18} />
                <span className="text-[11px] mt-0.5">新增</span>
              </div>
            )}
            {files.length >= maxFiles && maxFiles !== Infinity && (
              <div className="aspect-square rounded-xl bg-white/[0.02] flex flex-col items-center justify-center text-neutral-600">
                <span className="text-[10px] text-center leading-tight">已達<br/>上限</span>
              </div>
            )}
          </div>
        )}
 
        {/* EMPTY STATE */}
        {!hasFiles && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-neutral-400 pointer-events-none">
            <div className={`p-2.5 rounded-full mb-1.5 ${isDragging ? 'bg-[#96a585]/20 text-[#96a585]' : 'bg-white/[0.06] text-neutral-400'}`}>
              <Upload size={17} />
            </div>
            <p className="text-xs font-medium text-neutral-300">點擊或拖曳檔案至此</p>
            <p className="text-[11px] text-neutral-500 mt-0.5">JPG · PNG · WebP</p>
          </div>
        )}
      </div>
      {validationError && <p role="alert" className="mt-1.5 text-xs text-[#d9b166]">{validationError}</p>}
    </div>
  );
};

export default ImageUpload;
