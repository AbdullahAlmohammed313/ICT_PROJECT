import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const spec=JSON.parse(fs.readFileSync(path.join(root,'docs/contracts/openapi.v1.json'),'utf8'))
const operations=new Map(Object.entries(spec.paths).flatMap(([p,methods])=>Object.entries(methods).map(([m,o])=>[m.toUpperCase()+' '+p,o])))
const routes=[],visited=new Set(),controllers=new Set(),issues=[]
const decs=n=>ts.canHaveDecorators(n)?ts.getDecorators(n)??[]:[]
const decorator=(n,name)=>decs(n).map(d=>d.expression).find(e=>ts.isCallExpression(e)&&e.expression.getText()===name)
const strArg=d=>d?.arguments[0]&&ts.isStringLiteral(d.arguments[0])?d.arguments[0].text:undefined
const parse=f=>ts.createSourceFile(f,fs.readFileSync(f,'utf8'),ts.ScriptTarget.Latest,true)
function access(n){
  for(const name of ['Public','SessionOnly','RequirePermission']){
    const d=decorator(n,name)
    if(d)return name==='RequirePermission'?'permission:'+strArg(d):name
  }
}
function imports(sf){
  const map=new Map()
  for(const n of sf.statements.filter(ts.isImportDeclaration)){
    const source=n.moduleSpecifier.text
    if(!source.startsWith('.'))continue
    const target=path.resolve(path.dirname(sf.fileName),source.replace(/\.js$/,'.ts'))
    const names=n.importClause?.namedBindings
    if(names&&ts.isNamedImports(names))for(const e of names.elements)map.set(e.name.text,{file:target,name:e.propertyName?.text??e.name.text})
  }
  return map
}
function scanController(file,name){
  const identity=file+'#'+name
  if(controllers.has(identity))return
  controllers.add(identity)
  const sf=parse(file)
  const cls=sf.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text===name)
  const cd=cls&&decorator(cls,'Controller')
  if(!cls||!cd){issues.push('Missing controller '+identity);return}
  const prefix=strArg(cd)??''
  for(const method of cls.members.filter(ts.isMethodDeclaration)){
    for(const verb of ['Get','Post','Put','Patch','Delete','Head','Options']){
      const d=decorator(method,verb)
      if(!d)continue
      if(d.arguments.length&&!ts.isStringLiteral(d.arguments[0]))issues.push('Nonliteral route '+identity)
      const url='/'+[prefix,strArg(d)].filter(Boolean).join('/').replace(/:([A-Za-z0-9_]+)/g,'{$1}')
      const key=verb.toUpperCase()+' '+url
      const policy=access(method)??access(cls)??'MISSING'
      const status=decorator(method,'HttpCode')?.arguments[0]?.getText()??(verb==='Post'?'201':'200')
      routes.push({key,policy,status,file:path.relative(root,file),handler:method.name.getText()})
    }
  }
}
function scanModule(file,name){
  const key=file+'#'+name
  if(visited.has(key))return
  visited.add(key)
  const sf=parse(file),map=imports(sf)
  const cls=sf.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text===name)
  const meta=cls&&decorator(cls,'Module')?.arguments[0]
  if(!meta||!ts.isObjectLiteralExpression(meta)){issues.push('Missing module metadata '+key);return}
  for(const k of ['imports','controllers']){
    const prop=meta.properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText()===k)
    if(!prop)continue
    if(!ts.isArrayLiteralExpression(prop.initializer)){issues.push('Nonliteral '+k+' in '+key);continue}
    for(const n of prop.initializer.elements){
      if(!ts.isIdentifier(n)){if(k==='controllers')issues.push('Unresolved controller '+n.getText());continue}
      const target=map.get(n.text)
      if(!target){if(k==='controllers')issues.push('Unresolved controller '+n.text);continue}
      if(k==='imports')scanModule(target.file,target.name)
      else scanController(target.file,target.name)
    }
  }
}
scanModule(path.join(root,'src/app.module.ts'),'AppModule')
const keys=new Set()
for(const r of routes){
  if(keys.has(r.key))issues.push('Duplicate '+r.key)
  keys.add(r.key)
  const op=operations.get(r.key)
  if(!op){issues.push('Undocumented '+r.key);continue}
  const staff=op.security?.some(s=>s.staffSession)
  if(r.policy==='MISSING'||(r.policy==='Public'&&staff)||(r.policy!=='Public'&&!staff))issues.push('Access mismatch '+r.key)
  if(r.policy.startsWith('permission:')&&op['x-permission']!==r.policy.slice(11))issues.push('Permission mismatch '+r.key)
  if(!Object.keys(op.responses).filter(k=>k.startsWith('2')).includes(r.status))issues.push('Success status mismatch '+r.key)
  if(staff&&!op.parameters?.some(p=>p.name==='X-Masar-Session-User'&&p.in==='header'&&!p.required))issues.push('Missing expected-user header '+r.key)
}
for(const k of operations.keys())if(!keys.has(k))issues.push('Contract route not mounted '+k)
console.log(JSON.stringify({version:spec.info.version,registeredModules:visited.size,registeredControllers:controllers.size,actualRoutes:routes.length,contractOperations:operations.size,issues},null,2))
if(issues.length)process.exitCode=1
