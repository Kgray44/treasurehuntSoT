param([string]$Title)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = [Windows.Forms.Form]::new()
$form.Text = $Title
$form.Width = 520
$form.Height = 320
$form.StartPosition = 'CenterScreen'
$form.ShowInTaskbar = $true
$form.BackColor = [Drawing.Color]::LightSteelBlue
$form.Add_Paint({
    param($sender, $event)
    $event.Graphics.FillRectangle([Drawing.Brushes]::DarkSlateBlue, 35, 34, 140, 180)
    $event.Graphics.FillRectangle([Drawing.Brushes]::Goldenrod, 225, 52, 220, 162)
})
$form.Add_Shown({ [Console]::Out.WriteLine('READY') })
$limit = [Windows.Forms.Timer]::new()
$limit.Interval = 90000
$limit.Add_Tick({ $form.Close() })
$limit.Start()
[Windows.Forms.Application]::Run($form)
$limit.Dispose()
$form.Dispose()
