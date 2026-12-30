using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Text.RegularExpressions;
class Reader {
 [STAThread] static int Main(string[] args){
 try{
 if(args.Length!=1 || !Path.IsPathRooted(args[0]) || !args[0].EndsWith(".pdf",StringComparison.OrdinalIgnoreCase))throw new Exception("Expected a local PDF.");
 var source=Path.GetFullPath(args[0]);
 if(source.StartsWith(@"\\"))throw new Exception("Only local files are supported.");
 var root=File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"vault.txt")).Trim();
 if(!Path.IsPathRooted(root)||root.StartsWith(@"\\"))throw new Exception("Choose a local vault.");
 if(!Directory.Exists(Path.Combine(root,".obsidian")))throw new Exception("The configured vault is unavailable.");
 var config=Path.Combine(root,".obsidian");
 var plugins=Path.Combine(config,"community-plugins.json");
 var plugin=Path.Combine(config,"plugins","foliolark-papers");
 if(!File.Exists(Path.Combine(plugin,"main.js")) || !File.Exists(Path.Combine(plugin,"manifest.json")))
     throw new Exception("Boann is missing from the selected vault. Open Obsidian > Settings > Community plugins > Browse, install Boann and enable it. Your existing PDFs and notes will stay in place.");
 if(!File.Exists(plugins) || !File.ReadAllText(plugins).Contains("\"foliolark-papers\""))
     throw new Exception("Enable Boann in Obsidian > Settings > Community plugins, then open this attachment again.");
 var dir=Path.Combine(root,@"02 Literature\Zotero\PDF");
 Directory.CreateDirectory(dir);
 string id;
 using(var h=SHA256.Create())id=BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(source.ToUpperInvariant()))).Replace("-","").Substring(0,12);
 var title=Regex.Replace(Path.GetFileNameWithoutExtension(source),@"[\[\]#^%|]"," ").Trim();
 var full=title;
 if(title.Length>105)title=title.Substring(0,105).TrimEnd();
 var dest=Path.Combine(dir,title+" - "+id+".pdf");
 if(!File.Exists(dest)){
 using(var s=File.OpenRead(source)){
 byte[] b=new byte[1024]; if(!Encoding.ASCII.GetString(b,0,s.Read(b,0,b.Length)).Contains("%PDF-"))throw new Exception("Invalid PDF.");
 }
 var temp=Path.Combine(dir,"copy")+"."+Guid.NewGuid().ToString("N")+".tmp";
 try{File.Copy(source,temp);File.SetAttributes(temp,FileAttributes.Normal);File.Move(temp,dest);}
 finally{if(File.Exists(temp))File.Delete(temp);}
 }
 Process.Start(new ProcessStartInfo("obsidian://foliolark-papers?vault="+Uri.EscapeDataString(new DirectoryInfo(root).Name)+"&id="+id+"&title="+Uri.EscapeDataString(full)){UseShellExecute=true});
 return 0;
 }catch(Exception e){MessageBox.Show(e.Message,"Zotero → Obsidian");return 1;}
 }
}
