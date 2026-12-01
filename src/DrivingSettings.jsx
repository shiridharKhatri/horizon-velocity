import React, { useState } from 'react'
import { defaultBindings } from './engine/input.js'
import { controlRanges, drivingDefaults } from './state.js'

const labels = {
  throttle: 'Accelerate', brake: 'Brake / reverse', left: 'Steer left', right: 'Steer right',
  handbrake: 'Handbrake', boost: 'Arcade boost', camera: 'Camera', reset: 'Recover and repair', fullscreen: 'Fullscreen',
  lights: 'Headlights', map: 'Map', pause: 'Pause', photo: 'Photo', shiftUp: 'Shift up', shiftDown: 'Shift down', item: 'Use race item'
}
export const keyLabel = code => code.replace(/^Key|^Digit/, '').replace('Arrow', 'Arrow ').replace(/^Shift(Left|Right)$/, 'Shift')
const sliders = { steeringSensitivity: 'Steering sensitivity', smoothing: 'Input smoothing',
  controllerSensitivity: 'Controller sensitivity', cameraDistance: 'Chase distance (m)',
  cameraHeight: 'Chase height (m)', cameraSensitivity: 'Camera response' }

export function RangeSetting({prefs, change, name, title}) {
  const [min, max, step] = controlRanges[name]
  return <label>{title} · {Number(prefs[name].toFixed(2))}
    <input aria-label={title} type="range" {...{min,max,step}} value={prefs[name]}
      onChange={e => change({[name]: Number(e.target.value)})} /></label>
}

export function DrivingSettings({prefs, change}) {
  const [capture, setCapture] = useState(''), [notice, setNotice] = useState('')
  const bindings = {...defaultBindings, ...prefs.bindings}
  function bind(e, name) {
    if (capture !== name) return
    e.preventDefault()
    e.stopPropagation()
    if (e.code === 'Escape') { setCapture(''); return }
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !e.code) return
    const conflict = Object.keys(bindings).find(k => k !== name && bindings[k].includes(e.code))
    if (conflict) { setNotice('That key controls ' + labels[conflict].toLowerCase() + '.'); return }
    const codes = [e.code, ...defaultBindings[name].slice(1).filter(k => k !== e.code && !Object.entries(bindings).some(([other, keys]) => other !== name && keys.includes(k)))]
    change({bindings: {...prefs.bindings, [name]: codes}})
    setCapture(''); setNotice('')
  }
  return <>
    <label>Driving difficulty<select value={prefs.drivingMode} onChange={e=>change({drivingMode:e.target.value})}>
      {['Casual','Sport','Simulation'].map(m=><option key={m}>{m}</option>)}</select></label>
    {Object.entries({assistance:'Driving assistance',automatic:'Automatic transmission',arcadeBoost:'Arcade boost in solo play',reducedMotion:'Reduced camera motion'}).map(([key,title])=>
      <label key={key}>{title}<input type="checkbox" checked={prefs[key]} onChange={e=>change({[key]:e.target.checked})}/></label>)}
    {Object.entries(sliders).map(([name,title])=><RangeSetting key={name} {...{name,title,prefs,change}}/>)}
    <details><summary>Keyboard bindings</summary><p>Select a binding and press its new key. Escape cancels.</p>
      {Object.entries(labels).map(([name,title])=><div className="row" key={name}>{title}
        <button aria-label={'Bind '+title} onClick={()=>{setCapture(name);setNotice('')}} onBlur={()=>setCapture('')}
          onKeyDown={e=>bind(e,name)}>{capture===name?'Press a key':[...new Set(bindings[name].map(keyLabel))].join(' / ')}</button></div>)}
      <p role="status">{notice}</p></details>
    <p>Gamepad · left stick to steer, triggers to drive and brake, A for handbrake, B for boost.</p>
    <button onClick={()=>{change({...drivingDefaults});setNotice('');setCapture('')}}>Restore driving defaults</button>
  </>
}
