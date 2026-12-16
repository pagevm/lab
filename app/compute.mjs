// Device selection for the sample is independent of llama.cpp's inference buffers.
export async function adapter() {
  const gpu = await navigator.gpu?.requestAdapter({powerPreference:"high-performance"});
  return gpu?.info?.isFallbackAdapter ? null : gpu;
}

export function allocation() {
  let model=false, compute=false;
  const observe=(...args)=>{
    const line=args.join(" ");
    if (/load_tensors:\s+WebGPU\S*\s+model buffer size\s*=\s*[1-9]/i.test(line)) model=true;
    if (/sched_reserve:\s+WebGPU\S*\s+compute buffer size\s*=\s*[1-9]/i.test(line)) compute=true;
  };
  return {logger:{log:observe,debug:observe,warn:observe,error:observe}, confirmed:()=>model && compute};
}

export async function sampleDevice() {
  const gpu = await adapter();
  if (!gpu) return null;
  const device = await gpu.requestDevice();
  try {
    const module = device.createShaderModule({code:
      "@group(0) @binding(0) var<storage, read_write> data: array<f32>;\n"+
      "@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3<u32>) {\n"+
      "  let i = id.x + 1u;\n"+
      "  if (i < arrayLength(&data)) {data[i] = floor(data[i]/data[0] + 0.5) * data[0];}\n}"});
    const pipeline = await device.createComputePipelineAsync({layout:"auto",compute:{module,entryPoint:"main"}});
    return {
      close:()=>device.destroy(),
      async calculate(values,step) {
        const size=values.byteLength+4;
        const data=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
        let read;
        try {
          read=device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
          device.queue.writeBuffer(data,0,new Float32Array([step,...values]));
          const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:data}}]});
          const commands=device.createCommandEncoder();
          const pass=commands.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(Math.ceil(values.length/64));
          pass.end();
          commands.copyBufferToBuffer(data,0,read,0,size);
          device.queue.submit([commands.finish()]);
          await read.mapAsync(GPUMapMode.READ);
          return new Float32Array(read.getMappedRange()).slice(1);
        } finally {data.destroy();read?.destroy();}
      }
    };
  } catch(e) {device.destroy();throw e;}
}
