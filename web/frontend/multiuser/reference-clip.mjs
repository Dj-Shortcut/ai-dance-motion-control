import {ALL_FORMATS,BlobSource,BufferTarget,canEncodeAudio,Conversion,Input,Mp4OutputFormat,Output,WebMOutputFormat} from 'mediabunny';

// Read just the selected interval from the local File. Decoding against file
// timestamps avoids tying source motion and audio to the browser paint clock.
export async function prepareReferenceClip({file,video,crop,start,duration,onProgress,check}){
 const input=new Input({formats:ALL_FORMATS,source:new BlobSource(file)});
 try{
  const track=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();check();
  if(!track)throw Error('Deze bron bevat geen leesbare video.');
  const d=window.rigMedia.videoDimensions(video,crop);
  // Some browsers decode AAC but cannot encode it. The private normalizer also
  // accepts WebM, so these browsers can still trim audio to the selected samples.
  const webm=audio&&!await canEncodeAudio('aac',{sampleRate:await audio.getSampleRate(),numberOfChannels:await audio.getNumberOfChannels()});
  const format=webm?new WebMOutputFormat():new Mp4OutputFormat({fastStart:'in-memory'});
  const target=new BufferTarget(),output=new Output({format,target});
  const conversion=await Conversion.init({
   input,output,tracks:'primary',trim:{start,end:start+duration},tags:{},showWarnings:false,
   video:{codec:webm?'vp8':'avc',width:d.width,height:d.height,fit:'fill',allowTransformationMetadata:false,
    crop:{left:Math.round(d.sx),top:Math.round(d.sy),width:Math.round(d.sw),height:Math.round(d.sh)},
    bitrate:Math.min(6000000,Math.floor(16*1024*1024*8*.8/duration-192000)),frameRate:30,forceTranscode:true,
    // The existing 3-second server transform requests a short tail to keep
    // the last frame above its minimum. Repeat that frame without taking any
    // image or audio from outside the interval the user actually selected.
    ...(duration===3?{process(sample){
     if(sample.timestamp+sample.duration<duration-.001)return sample;
     const tail=sample.clone();tail.setTimestamp(duration);tail.setDuration(.14);return [sample,tail];
    }}:{})},
   audio:webm?{codec:'opus',sampleRate:48000,forceTranscode:true}:{codec:'aac',forceTranscode:true},
  });
  check();
  if(!conversion.isValid||!conversion.utilizedTracks.includes(track)||audio&&!conversion.utilizedTracks.includes(audio))throw Error('Deze browser kan dit fragment met het oorspronkelijke geluid niet voorbereiden.');
  conversion.onProgress=p=>{
   try{check();onProgress(p);}catch{void conversion.cancel().catch(()=>{});}
  };
  await conversion.execute();check();
  const blob=new Blob([target.buffer],{type:webm?'video/webm':'video/mp4'});
  if(!blob.size||blob.size>16*1024*1024)throw Error('Het voorbereide fragment is te groot. Kies een korter fragment.');
  return {blob};
 }finally{input.dispose();}
}
