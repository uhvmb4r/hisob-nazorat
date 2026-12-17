const path = {
  dirname: (p: string) => p.split("/").slice(0, -1).join("/") || "/",
  join: (...p: string[]) => p.join("/"),
};
export default path;
