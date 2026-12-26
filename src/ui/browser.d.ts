// Chrome 和 Edge 才有，标准的类型里还没收
interface FileSystemDirectoryHandle {
  requestPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
}
interface Window {
  showDirectoryPicker?(o: { mode: "readwrite" }): Promise<FileSystemDirectoryHandle>;
}
